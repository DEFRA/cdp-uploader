import { beforeEach, describe, expect, test, vi } from 'vitest'

import { handleFile } from '#/server/upload-and-scan/helpers/handle-file.js'
import { uploadFile } from '#/server/upload-and-scan/helpers/upload-file.js'
import { fileErrors } from '#/server/common/constants/file-errors.js'

vi.mock('#/server/upload-and-scan/helpers/upload-file.js', () => ({
  uploadFile: vi.fn()
}))

class Metrics {
  timer = vi.fn()
  counter = vi.fn()
  byteSize = vi.fn()
  millis = vi.fn()
}

describe('#handleFile', () => {
  const mockUploadDetails = (uploadId) => ({
    uploadId,
    request: {
      redirect: 'http://redirect.com',
      s3Bucket: 'cdp-example-node-frontend',
      s3Path: '/mock-destination',
      metadata: {}
    },
    uploadStatus: 'initiated',
    initiated: '2024-04-26T13:49:04.788Z',
    fields: {
      button: 'upload'
    },
    fileIds: []
  })

  const mockFileLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  }

  const mockLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    child: vi.fn(() => mockFileLogger)
  }

  const mockRequest = {
    dynamoDb: {
      storeFileDetails: vi.fn()
    },
    logger: mockLogger,
    s3: {
      send: vi.fn()
    },
    metrics: () => new Metrics()
  }

  beforeEach(() => {
    vi.mocked(uploadFile).mockReset()
    mockFileLogger.warn.mockClear()
  })

  test('Should provide expected filePart', async () => {
    const uploadId = 'upload-id-6a38-4350-b0e1-b571b839d902'

    expect(
      await handleFile(
        uploadId,
        mockUploadDetails(uploadId),
        { filename: 'file-id-678910' },
        mockRequest
      )
    ).toMatchObject({
      filename: 'file-id-678910'
    })
  })

  test('Should reject empty files', async () => {
    const uploadId = 'upload-id-6a38-4350-b0e1-b571b839d902'

    expect(
      await handleFile(
        uploadId,
        mockUploadDetails(uploadId),
        { contentLength: 0 },
        mockRequest
      )
    ).toMatchObject({
      missing: true
    })

    expect(mockRequest.dynamoDb.storeFileDetails).not.toHaveBeenCalled()
  })

  test('Should reject files that exceed the max size', async () => {
    const uploadId = 'upload-id-6a38-4350-b0e1-b571b839d902'

    const { fileId } = await handleFile(
      uploadId,
      {
        ...mockUploadDetails(uploadId),
        request: { maxFileSize: 1000 * 1000 }
      },
      { contentLength: 1000 * 1000 + 1 },
      mockRequest
    )

    expect(mockRequest.dynamoDb.storeFileDetails).toHaveBeenLastCalledWith(
      uploadId,
      fileId,
      expect.objectContaining({
        hasError: true,
        errorMessage: 'The selected file must be smaller than 1 MB',
        errorCode: fileErrors.tooBig.code,
        errorParams: {
          maxFileSize: 1000 * 1000,
          maxFileSizeFormatted: '1 MB'
        },
        fileStatus: 'rejected'
      })
    )
  })

  test('Should reject files that exceed the max size and show the error in KB if its low enough', async () => {
    const uploadId = 'upload-id-6a38-4350-b0e1-b571b839d902'

    const { fileId } = await handleFile(
      uploadId,
      {
        ...mockUploadDetails(uploadId),
        request: { maxFileSize: 256 * 1000 }
      },
      { contentLength: 2 * 1000 * 1000 },
      mockRequest
    )

    expect(mockRequest.dynamoDb.storeFileDetails).toHaveBeenLastCalledWith(
      uploadId,
      fileId,
      expect.objectContaining({
        hasError: true,
        errorMessage: 'The selected file must be smaller than 256 kB',
        errorCode: fileErrors.tooBig.code,
        errorParams: {
          maxFileSize: 256 * 1000,
          maxFileSizeFormatted: '256 kB'
        },
        fileStatus: 'rejected'
      })
    )
  })

  test('Should reject files that are not the correct mime type', async () => {
    const uploadId = 'upload-id-6a38-4350-b0e1-b571b839d902'

    const { fileId } = await handleFile(
      uploadId,
      {
        ...mockUploadDetails(uploadId),
        request: {
          mimeTypes: [
            'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'text/csv',
            'application/vnd.oasis.opendocument.text',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'application/vnd.ms-excel',
            'application/rtf',
            'text/plain',
            'application/pdf',
            'image/png'
          ]
        }
      },
      { contentType: 'image/jpeg', contentLength: 100 },
      mockRequest
    )

    expect(mockRequest.dynamoDb.storeFileDetails).toHaveBeenLastCalledWith(
      uploadId,
      fileId,
      expect.objectContaining({
        hasError: true,
        errorMessage:
          'The selected file must be a DOC, DOCX, CSV, ODT, XLSX, XLS, RTF, TXT, PDF or PNG',
        errorCode: fileErrors.wrongType.code,
        errorParams: {
          mimeTypes: [
            'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'text/csv',
            'application/vnd.oasis.opendocument.text',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'application/vnd.ms-excel',
            'application/rtf',
            'text/plain',
            'application/pdf',
            'image/png'
          ],
          fileExtensions: [
            'DOC',
            'DOCX',
            'CSV',
            'ODT',
            'XLSX',
            'XLS',
            'RTF',
            'TXT',
            'PDF',
            'PNG'
          ]
        },
        fileStatus: 'rejected'
      })
    )
  })

  test('Should accept files when the mime type has different casing', async () => {
    const uploadId = 'upload-id-6a38-4350-b0e1-b571b839d902'

    const { fileId } = await handleFile(
      uploadId,
      {
        ...mockUploadDetails(uploadId),
        request: {
          mimeTypes: ['application/pdf']
        }
      },
      { contentType: 'Application/PDF', contentLength: 100 },
      mockRequest
    )

    expect(mockRequest.dynamoDb.storeFileDetails).toHaveBeenLastCalledWith(
      uploadId,
      fileId,
      expect.objectContaining({
        fileStatus: 'pending',
        contentType: 'Application/PDF'
      })
    )
  })

  test('uses the content length returned by uploadFile', async () => {
    const uploadId = 'upload-id-6a38-4350-b0e1-b571b839d902'

    vi.mocked(uploadFile).mockResolvedValue({
      fileLength: 1234,
      detectedType: 'application/pdf',
      checksumSha256: 'fake-checksum'
    })

    const response = await handleFile(
      uploadId,
      mockUploadDetails(uploadId),
      { contentLength: 1234, fileStream: {} },
      mockRequest
    )

    expect(response.contentLength).toBe(1234)
    expect(response.detectedContentType).toBe('application/pdf')
    expect(response.checksumSha256).toBe('fake-checksum')
  })
})
