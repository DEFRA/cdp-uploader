import { Readable } from 'node:stream'
import { handleFile } from '~/src/server/upload-and-scan/helpers/handle-file.js'
import { createUploadLogger } from '~/src/server/common/helpers/logging/logger.js'
import {
  isInitiated,
  uploadStatus
} from '~/src/server/common/helpers/upload-status.js'
import { processScanComplete } from '~/src/server/scan/listener/helpers/process-scan-complete.js'
import { fileErrors } from '~/src/server/common/constants/file-errors.js'
import { fileStatus } from '~/src/server/common/constants/file-status.js'
import { deleteSqsMessage } from '~/src/server/common/helpers/sqs/delete-sqs-message.js'

export async function handleDownloadRequests(message, queueUrl, server) {
  const { logger, dynamoDb, metrics, sqs } = server
  const receiptHandle = message.ReceiptHandle
  const payload = JSON.parse(message.Body)
  const uploadId = payload.uploadId

  const uploadDetails = await dynamoDb.findUploadDetails(uploadId)
  const uploadLogger = createUploadLogger(logger, uploadDetails)

  if (!uploadDetails) {
    uploadLogger.error(`uploadId ${uploadId} not found. Deleting SQS message`)
    await deleteSqsMessage(sqs, queueUrl, receiptHandle)
    return
  }
  uploadLogger.debug({ uploadDetails }, `Download urls request received`)

  // Upload link has already been used
  if (!isInitiated(uploadDetails.uploadStatus)) {
    uploadLogger.warn(
      `uploadId ${uploadId} has already been used to download files`
    )
    await deleteSqsMessage(sqs, queueUrl, receiptHandle)
    return
  }

  const downloadUrls = uploadDetails.request.downloadUrls

  uploadDetails.pending = new Date().toISOString()
  uploadDetails.uploadStatus = uploadStatus.pending.description

  // If no files are submitted jump straight to 'ready'.
  if (downloadUrls.length === 0) {
    uploadDetails.uploadStatus = uploadStatus.ready.description
  }

  await dynamoDb.storeUploadDetails(uploadDetails)

  const fileResponses = await Promise.all(
    downloadUrls.map(async (url) => {
      const res = await fetch(url)
      const contentType = res.headers.get('content-type') ?? undefined
      const contentLengthHeader = res.headers.get('content-length')
      const contentLength = contentLengthHeader
        ? Number(contentLengthHeader)
        : undefined

      const filename = new URL(url).pathname.split('/').pop()

      let customRejection = {}

      if (!res.ok) {
        const errBody = await res.text().catch(() => '')

        uploadLogger.error(`HTTP ${res.status} fetching ${url}: ${errBody}`)

        customRejection = {
          fileStatus: fileStatus.rejected,
          hasError: true,
          errorMessage: fileErrors.downloadFailed.message,
          errorCode: fileErrors.downloadFailed.code
        }
      }

      const fileStream =
        res.ok && res.body
          ? Readable.from(res.body, { objectMode: false })
          : Readable.from([])

      const file = {
        contentType,
        contentLength,
        fileStream,
        filename
      }

      try {
        const fileResponse = await handleFile(
          uploadId,
          uploadDetails,
          file,
          server,
          customRejection
        )

        const { missing, fileId } = fileResponse

        if (missing) {
          return {}
        }

        // This will update the uploadDetails - add file information to file stored in DynamoDB (not here)
        const responseValue = {
          fileId,
          filename: fileResponse.filename,
          contentType,
          downloadUrl: url
        }

        return { responseValue, fileId, status: fileResponse.fileStatus }
      } finally {
        if (!fileStream.readableEnded && !fileStream.destroyed) {
          fileStream.destroy()
        }
      }
    })
  )

  const elemFields = []
  const fileStatuses = []
  for (const response of fileResponses) {
    const { responseValue, fileId, status } = response
    if (responseValue || responseValue === '') {
      elemFields.push(responseValue)
    }
    if (fileId && status) {
      uploadDetails.fileIds.push(fileId)
      fileStatuses.push({ fileId, status })
    }
  }
  if (elemFields.length > 1) {
    uploadDetails.form.files = elemFields
  } else if (elemFields.length === 1) {
    uploadDetails.form.file = elemFields[0]
  }

  uploadDetails.pending = new Date().toISOString()
  uploadDetails.uploadStatus = uploadStatus.pending.description

  // If no files are submitted jump straight to 'ready'.
  if (fileStatuses.length === 0) {
    uploadDetails.uploadStatus = uploadStatus.ready.description
  }

  await dynamoDb.storeUploadDetails(uploadDetails)

  // If a file was rejected during the upload trigger processScanComplete
  // This will ensure the overall status gets updated.
  for (const response of fileResponses) {
    if (response.status === fileStatus.rejected) {
      await processScanComplete(uploadId, response.fileId, server)
    }
  }

  await deleteSqsMessage(server.sqs, queueUrl, receiptHandle)
  await metrics().counter('download-received')
}
