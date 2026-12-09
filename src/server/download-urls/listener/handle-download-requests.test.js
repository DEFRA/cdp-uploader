import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'

import { createUploadLogger } from '#/server/common/helpers/logging/logger.js'
import { processScanComplete } from '#/server/scan/listener/helpers/process-scan-complete.js'
import { deleteSqsMessage } from '#/server/common/helpers/sqs/delete-sqs-message.js'
import { fileErrors } from '#/server/common/constants/file-errors.js'
import { fileStatus } from '#/server/common/constants/file-status.js'
import { handleFile } from '#/server/upload-and-scan/helpers/handle-file.js'
import { handleDownloadRequests } from '#/server/download-urls/listener/handle-download-requests.js'

vi.mock('#/server/common/helpers/logging/logger.js')
vi.mock('#/server/common/helpers/sqs/delete-sqs-message.js')
vi.mock('#/server/scan/listener/helpers/process-scan-complete.js')
vi.mock('#/server/upload-and-scan/helpers/handle-file.js', () => ({
  handleFile: vi.fn()
}))

describe('#handleDownloadRequests', () => {
  const mockFetch = vi.spyOn(globalThis, 'fetch')
  const mockFindUploadDetails = vi.fn()
  const mockStoreUploadDetails = vi.fn()

  class Metrics {
    timer = vi.fn()
    counter = vi.fn()
    byteSize = vi.fn()
    millis = vi.fn()
  }

  const metricsInstance = new Metrics()

  const mockServer = {
    sqs: { name: 'mock Sqs' },
    dynamoDb: {
      findUploadDetails: mockFindUploadDetails,
      storeUploadDetails: mockStoreUploadDetails
    },
    logger: {
      info: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
      debug: vi.fn()
    },
    metrics: () => metricsInstance
  }

  const mockUploadLogger = {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn()
  }

  const mockHandleFile = vi.mocked(handleFile)
  const mockCreateUploadLogger = vi.mocked(createUploadLogger)

  beforeEach(() => {
    vi.clearAllMocks()
    mockFetch.mockReset()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2024-04-29T14:10:00'))
    mockCreateUploadLogger.mockReturnValue(mockUploadLogger)
  })

  afterAll(() => {
    vi.useRealTimers()
    mockFetch.mockRestore()
  })

  const baseMessage = {
    ReceiptHandle: 'mock-receipt-handle',
    Body: JSON.stringify({ uploadId: 'mock-upload-id' })
  }

  describe('When upload details are not found', () => {
    beforeEach(async () => {
      mockFindUploadDetails.mockResolvedValue(null)

      await handleDownloadRequests(baseMessage, 'mock-queue-url', mockServer)
    })

    test('Should log and delete SQS message', () => {
      expect(mockUploadLogger.error).toHaveBeenCalledWith(
        'uploadId mock-upload-id not found. Deleting SQS message'
      )
      expect(deleteSqsMessage).toHaveBeenCalledWith(
        { name: 'mock Sqs' },
        'mock-queue-url',
        'mock-receipt-handle'
      )
    })
  })

  describe('When upload is already used (not initiated)', () => {
    beforeEach(async () => {
      mockFindUploadDetails.mockResolvedValue({
        uploadId: 'mock-upload-id',
        uploadStatus: 'ready',
        request: { downloadUrls: [] }
      })

      await handleDownloadRequests(baseMessage, 'mock-queue-url', mockServer)
    })

    test('Should log warning and delete SQS message', () => {
      expect(mockUploadLogger.warn).toHaveBeenCalledWith(
        'uploadId mock-upload-id has already been used to download files'
      )
      expect(deleteSqsMessage).toHaveBeenCalledTimes(1)
    })
  })

  describe('When there are no download URLs', () => {
    beforeEach(async () => {
      mockFindUploadDetails.mockResolvedValue({
        uploadId: 'mock-upload-id',
        uploadStatus: 'initiated',
        request: { downloadUrls: [] },
        fileIds: [],
        form: {}
      })

      await handleDownloadRequests(baseMessage, 'mock-queue-url', mockServer)
    })

    test('Should set uploadStatus to ready', () => {
      expect(mockStoreUploadDetails).toHaveBeenCalledWith(
        expect.objectContaining({ uploadStatus: 'ready' })
      )
    })

    test('Should delete SQS message and increment counter', () => {
      expect(deleteSqsMessage).toHaveBeenCalledWith(
        { name: 'mock Sqs' },
        'mock-queue-url',
        'mock-receipt-handle'
      )
      expect(mockServer.metrics().counter).toHaveBeenCalledWith(
        'download-received'
      )
    })
  })

  describe('When download URL fetch fails (HTTP 404)', () => {
    beforeEach(async () => {
      mockFetch.mockResolvedValue(new Response('Not found', { status: 404 }))

      mockFindUploadDetails.mockResolvedValue({
        uploadId: 'mock-upload-id',
        uploadStatus: 'initiated',
        request: { downloadUrls: ['http://example.com/test.jpg'] },
        fileIds: [],
        form: {}
      })

      mockHandleFile.mockResolvedValue({
        fileId: 'mock-file-id',
        filename: 'test.jpg',
        fileStatus: fileStatus.rejected
      })

      await handleDownloadRequests(baseMessage, 'mock-queue-url', mockServer)
    })

    test('Should log HTTP error and call handleFile with rejection info', () => {
      expect(mockUploadLogger.error).toHaveBeenCalledWith(
        'HTTP 404 fetching http://example.com/test.jpg: Not found'
      )

      expect(mockHandleFile).toHaveBeenCalledWith(
        'mock-upload-id',
        expect.any(Object),
        expect.objectContaining({
          filename: 'test.jpg'
        }),
        mockServer,
        {
          fileStatus: fileStatus.rejected,
          hasError: true,
          errorMessage: fileErrors.downloadFailed.message,
          errorCode: fileErrors.downloadFailed.code
        }
      )
    })

    test('Should trigger processScanComplete for rejected file', () => {
      expect(processScanComplete).toHaveBeenCalledWith(
        'mock-upload-id',
        'mock-file-id',
        mockServer
      )
    })

    test('Should delete SQS message and increment counter', () => {
      expect(deleteSqsMessage).toHaveBeenCalledTimes(1)
      expect(mockServer.metrics().counter).toHaveBeenCalledWith(
        'download-received'
      )
    })
  })

  describe('When download URL succeeds', () => {
    beforeEach(async () => {
      mockFetch.mockResolvedValue(
        new Response(Buffer.alloc(1024), {
          status: 200,
          headers: {
            'content-type': 'image/jpeg',
            'content-length': '1024'
          }
        })
      )

      mockFindUploadDetails.mockResolvedValue({
        uploadId: 'mock-upload-id',
        uploadStatus: 'initiated',
        request: { downloadUrls: ['http://example.com/photo.jpg'] },
        fileIds: [],
        form: {}
      })

      mockHandleFile.mockResolvedValue({
        fileId: 'mock-file-id',
        filename: 'photo.jpg',
        fileStatus: fileStatus.complete
      })

      await handleDownloadRequests(baseMessage, 'mock-queue-url', mockServer)
    })

    test('Should call fetch with expected URL', () => {
      expect(mockFetch).toHaveBeenCalledWith('http://example.com/photo.jpg')
    })

    test('Should pass file metadata to handleFile', () => {
      expect(mockHandleFile).toHaveBeenCalledWith(
        'mock-upload-id',
        expect.any(Object),
        expect.objectContaining({
          contentType: 'image/jpeg',
          contentLength: 1024,
          filename: 'photo.jpg'
        }),
        mockServer,
        {}
      )
    })

    test('Should store upload details twice (before and after processing)', () => {
      expect(mockStoreUploadDetails).toHaveBeenCalledTimes(2)
    })

    test('Should delete SQS message and increment metric counter', () => {
      expect(deleteSqsMessage).toHaveBeenCalledWith(
        { name: 'mock Sqs' },
        'mock-queue-url',
        'mock-receipt-handle'
      )
      expect(mockServer.metrics().counter).toHaveBeenCalledWith(
        'download-received'
      )
    })
  })
})
