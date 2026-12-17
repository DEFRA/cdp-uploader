import { config } from '#/config/config.js'
import { uploadFile } from '#/server/upload-and-scan/helpers/upload-file.js'
import { fileStatus } from '#/server/common/constants/file-status.js'
import { fileErrors } from '#/server/common/constants/file-errors.js'
import { filesize } from 'filesize'
import crypto from 'node:crypto'
import { createFileLogger } from '#/server/common/helpers/logging/logger.js'
import mime from 'mime-types'
import rfc2047 from 'rfc2047'

const quarantineBucket = config.get('quarantineBucket')
const uploaderMaxSize = config.get('maxFileSize')

async function handleFile(
  uploadId,
  uploadDetails,
  file,
  { s3, dynamoDb, metrics, logger },
  customRejection = {}
) {
  const fileId = crypto.randomUUID()
  const fileLogger = createFileLogger(logger, uploadDetails, fileId)
  const { filename, contentType, contentLength, fileStream } = file
  const fileKey = `${uploadId}/${fileId}`
  const mimeTypes = uploadDetails.request?.mimeTypes
  const maxFileSize = uploadDetails.request?.maxFileSize || uploaderMaxSize

  const encodedFilename = rfc2047.encode(filename)
  await metrics().counter('file-received')

  const response = {
    uploadId,
    fileId,
    fileStatus: fileStatus.pending,
    pending: new Date().toISOString(),
    contentLength,
    ...(contentType && { contentType }),
    ...(filename && { filename }),
    ...rejectMissingFile(file),
    ...rejectZeroLengthFile(file),
    ...rejectTooBigFile(file, maxFileSize),
    ...rejectWrongMimeType(contentType, mimeTypes),
    ...(customRejection && { ...customRejection })
  }

  const shouldUploadFile = !response.missing && !response.hasError && fileStream

  if (shouldUploadFile) {
    fileLogger.info({ uploadDetails }, `Uploading fileId ${fileId}`)
    const metadata = {
      uploadId,
      fileId,
      ...(contentType && { contentType }),
      ...(encodedFilename && { encodedFilename })
    }

    // TODO: check result of upload and redirect on error
    const uploadResult = await uploadFile(
      s3,
      quarantineBucket,
      fileKey,
      fileStream,
      contentLength,
      metadata,
      fileLogger
    )

    fileLogger.debug({ uploadResult }, `Upload complete for fileId ${fileId}`)

    response.detectedContentType = uploadResult.detectedType
    response.contentLength = uploadResult.fileLength
    response.checksumSha256 = uploadResult.checksumSha256
    if (response.contentLength) {
      await metrics().byteSize('file-size', response.contentLength)
    }
  }

  if (!response.missing) {
    await dynamoDb.storeFileDetails(uploadId, fileId, response)
  }
  return response
}

function rejectMissingFile(file) {
  const missingFile =
    file.contentLength === 0 && (!file.filename || file.filename === '')
  return missingFile ? { missing: true } : {}
}

function rejectZeroLengthFile(file) {
  const zeroLengthFile = file.contentLength === 0 && file.filename !== ''
  // Reject zero length response
  return zeroLengthFile
    ? {
        fileStatus: fileStatus.rejected,
        hasError: true,
        errorMessage: fileErrors.empty.message,
        errorCode: fileErrors.empty.code
      }
    : {}
}

function rejectTooBigFile(file, maxFileSize) {
  // Reject file if it's too big
  const maxFileSizeFormatted = filesize(maxFileSize, { standard: 'si' })

  return file.contentLength > maxFileSize
    ? {
        fileStatus: fileStatus.rejected,
        hasError: true,
        errorMessage: fileErrors.tooBig.message.replace(
          '$MAXSIZE',
          maxFileSizeFormatted
        ),
        errorCode: fileErrors.tooBig.code,
        errorParams: {
          maxFileSize,
          maxFileSizeFormatted
        }
      }
    : {}
}

function rejectWrongMimeType(contentType, mimeTypes) {
  // Reject file if the mime types dont match
  // TODO: what do we do with the detected mime type
  const mimeTypeMismatch =
    mimeTypes &&
    !mimeTypes.some((m) => m.toLowerCase() === contentType?.toLowerCase())

  if (!mimeTypeMismatch) {
    return {}
  }

  const fileExtensions = Array.from(
    new Set(
      mimeTypes
        .map((mimeType) => mime.extension(mimeType))
        .filter(Boolean)
        .map((extension) => extension.toUpperCase())
    )
  )

  const createMessage = () => {
    const extensions = [...fileExtensions]
    const last = extensions.pop()

    return extensions.length ? `${extensions.join(', ')} or ${last}` : last
  }

  return {
    fileStatus: fileStatus.rejected,
    hasError: true,
    errorMessage: fileErrors.wrongType.message.replace(
      '$MIMETYPES',
      createMessage()
    ),
    errorCode: fileErrors.wrongType.code,
    errorParams: {
      mimeTypes,
      fileExtensions
    }
  }
}

export { handleFile }
