import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi
} from 'vitest'

import { createLogger } from '#/server/common/helpers/logging/logger.js'
import { moveS3Object } from '#/server/common/helpers/s3/move-s3-object.js'
import { handleScanResult } from '#/server/scan/listener/handle-scan-result.js'
import { fileDetailsPendingFixture } from '#/__fixtures__/file-details-pending.js'
import { uploadDetailsReadyFixture } from '#/__fixtures__/upload-details-ready.js'
import { deleteSqsMessage } from '#/server/common/helpers/sqs/delete-sqs-message.js'
import { uploadDetailsPendingFixture } from '#/__fixtures__/upload-details-pending.js'
import { virusCheckMessageCleanFixture } from '#/__fixtures__/virus-check-message-clean.js'
import { processScanComplete } from '#/server/scan/listener/helpers/process-scan-complete.js'
import { virusCheckMessageInfectedFixture } from '#/__fixtures__/virus-check-message-infected.js'

vi.mock('#/server/common/helpers/sqs/delete-sqs-message.js')
vi.mock('#/server/scan/listener/helpers/process-scan-complete.js')
vi.mock('#/server/common/helpers/s3/move-s3-object.js')

class Metrics {
  counter = vi.fn()
  byteSize = vi.fn()
  millis = vi.fn()
}

const virusCheckMessageScanLimitExceededFixture = {
  ...virusCheckMessageInfectedFixture,
  Body: JSON.stringify({
    ...JSON.parse(virusCheckMessageInfectedFixture.Body),
    message: `cleanfile.txt: Heuristics.Limits.Exceeded.MaxScanTime FOUND
----------- SCAN SUMMARY -----------
Infected files: 1`
  })
}

describe('#handleScanResult', () => {
  const logger = createLogger()
  const mockMetrics = new Metrics()
  const mockFindUploadDetails = vi.fn()
  const mockStoreUploadDetails = vi.fn()
  const mockStoreFileDetails = vi.fn()
  const mockServer = {
    sqs: { name: 'mock Sqs' },
    dynamoDb: {
      findUploadDetails: mockFindUploadDetails,
      storeUploadDetails: mockStoreUploadDetails,
      storeFileDetails: mockStoreFileDetails
    },
    metrics: () => mockMetrics,
    logger
  }
  const mockLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  }

  // @ts-expect-error mocking working as expected, type ignored
  const loggerChildSpy = vi.spyOn(logger, 'child').mockReturnValue(mockLogger)
  const mockMoveS3Object = vi.mocked(moveS3Object)

  beforeAll(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2024-04-29T14:10:00.000Z'))
  })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterAll(() => {
    vi.useRealTimers()
  })

  describe('When upload details are not found', () => {
    let result

    beforeEach(async () => {
      mockFindUploadDetails.mockResolvedValue(null)

      result = await handleScanResult(
        virusCheckMessageCleanFixture,
        'mock-virus-scan-queue-url',
        mockServer
      )
    })

    test('Should set up child logger as expected', () => {
      expect(loggerChildSpy).toHaveBeenCalledTimes(1)
    })

    test('Should log expected error', () => {
      expect(mockLogger.error).toHaveBeenCalledTimes(1)
      expect(mockLogger.error).toHaveBeenCalledWith(
        'No record of uploadId found in DynamoDB for ba0a64c7-8b1c-4237-9256-b9c4a3c8fe68/d3e1ccfa-3f58-435d-af9a-dad7b20ab11b, ignoring scan result. May be expired'
      )
    })

    test('Should return "undefined"', () => {
      expect(result).toBeUndefined()
    })

    test('Should not have called process scan complete', () => {
      expect(processScanComplete).not.toHaveBeenCalled()
    })
  })

  describe('When file details are not found', () => {
    let result

    beforeEach(async () => {
      mockFindUploadDetails.mockResolvedValue(uploadDetailsReadyFixture)

      result = await handleScanResult(
        virusCheckMessageCleanFixture,
        'mock-virus-scan-queue-url',
        mockServer
      )
    })

    test('Should set up child logger as expected', () => {
      expect(loggerChildSpy).toHaveBeenCalledTimes(1)
      expect(loggerChildSpy).toHaveBeenCalledWith({
        'cdp-uploader': {
          fileId: 'd3e1ccfa-3f58-435d-af9a-dad7b20ab11b',
          fileIds: ['7507f65a-acb5-41f2-815f-719fbbd47ee5'],
          uploadId: 'f5aa7920-6c3d-4090-a0c5-a0002df2c285',
          uploadStatus: 'ready'
        }
      })
    })

    test('Should log expected error', () => {
      expect(mockLogger.error).toHaveBeenCalledTimes(1)
      expect(mockLogger.error).toHaveBeenCalledWith(
        'uploadId ba0a64c7-8b1c-4237-9256-b9c4a3c8fe68 - No record of ba0a64c7-8b1c-4237-9256-b9c4a3c8fe68/d3e1ccfa-3f58-435d-af9a-dad7b20ab11b found in DynamoDB, ignoring scan result. May be expired'
      )
    })

    test('Should return "undefined"', () => {
      expect(result).toBeUndefined()
    })

    test('Should not have called process scan complete', () => {
      expect(processScanComplete).not.toHaveBeenCalled()
    })
  })

  describe('When file is "infected"', () => {
    let result

    beforeEach(async () => {
      // Copies needed due to mutations within the file being tested
      const uploadDetailsPendingFixtureCopy = {
        ...uploadDetailsPendingFixture,
        files: {
          'd3e1ccfa-3f58-435d-af9a-dad7b20ab11b': {
            ...fileDetailsPendingFixture
          }
        }
      }

      mockFindUploadDetails.mockResolvedValue(uploadDetailsPendingFixtureCopy)

      result = await handleScanResult(
        virusCheckMessageInfectedFixture,
        'mock-virus-scan-queue-url',
        mockServer
      )
    })

    test('Should set up child logger as expected', () => {
      expect(loggerChildSpy).toHaveBeenCalledTimes(1)
      expect(loggerChildSpy).toHaveBeenNthCalledWith(1, {
        'cdp-uploader': {
          fileId: 'd3e1ccfa-3f58-435d-af9a-dad7b20ab11b',
          fileIds: ['d3e1ccfa-3f58-435d-af9a-dad7b20ab11b'],
          uploadId: 'ba0a64c7-8b1c-4237-9256-b9c4a3c8fe68',
          uploadStatus: 'pending'
        }
      })
    })

    test('Should store file details', () => {
      expect(mockStoreFileDetails).toHaveBeenCalledTimes(1)
      expect(mockStoreFileDetails).toHaveBeenCalledWith(
        'ba0a64c7-8b1c-4237-9256-b9c4a3c8fe68',
        'd3e1ccfa-3f58-435d-af9a-dad7b20ab11b',
        {
          detectedContentType: 'image/webp',
          contentLength: 25624,
          contentType: 'image/jpeg',
          errorMessage: 'The selected file contains a virus',
          errorCode: 'FILE_VIRUS',
          fileId: 'd3e1ccfa-3f58-435d-af9a-dad7b20ab11b',
          fileStatus: 'rejected',
          filename: 'shoot.jpg',
          hasError: true,
          pending: '2024-04-29T13:41:47.466Z',
          scanned: '2024-04-29T14:10:00.000Z',
          uploadId: 'ba0a64c7-8b1c-4237-9256-b9c4a3c8fe68',
          checksumSha256: 'bng5jOVC6TxEgwTUlX4DikFtDEYEc8vQTsOP0ZAv21c='
        }
      )
    })

    test('Should log expected info', () => {
      expect(mockLogger.info).toHaveBeenCalledTimes(1)
      expect(mockLogger.info).toHaveBeenCalledWith(
        'Virus found. Message: contains super ugly horrible virus!'
      )
    })

    test('Should increment infected metric', () => {
      const counterCalls = mockMetrics.counter.mock.calls.map(
        ([metricName]) => metricName
      )
      expect(counterCalls).toContain('file-infected')
      expect(counterCalls).not.toContain('file-scan-limit-exceeded')
    })

    test('Should delete Sqs message', () => {
      expect(deleteSqsMessage).toHaveBeenCalledTimes(1)
      expect(deleteSqsMessage).toHaveBeenCalledWith(
        { name: 'mock Sqs' },
        'mock-virus-scan-queue-url',
        '123456-78910'
      )
    })

    test('Should call process scan complete with expected values', () => {
      expect(processScanComplete).toHaveBeenCalledTimes(1)
      expect(processScanComplete).toHaveBeenCalledWith(
        'ba0a64c7-8b1c-4237-9256-b9c4a3c8fe68',
        'd3e1ccfa-3f58-435d-af9a-dad7b20ab11b',
        mockServer
      )
    })

    test('Should return "undefined"', () => {
      expect(result).toBeUndefined()
    })
  })

  describe('When file scan exceeds ClamAV limits', () => {
    let result

    beforeEach(async () => {
      // Copies needed due to mutations within the file being tested
      const uploadDetailsPendingFixtureCopy = {
        ...uploadDetailsPendingFixture,
        files: {
          'd3e1ccfa-3f58-435d-af9a-dad7b20ab11b': {
            ...fileDetailsPendingFixture
          }
        }
      }

      mockFindUploadDetails.mockResolvedValue(uploadDetailsPendingFixtureCopy)

      result = await handleScanResult(
        virusCheckMessageScanLimitExceededFixture,
        'mock-virus-scan-queue-url',
        mockServer
      )
    })

    test('Should mark file as upload failed and rejected', () => {
      expect(mockStoreFileDetails).toHaveBeenCalledTimes(1)
      expect(mockStoreFileDetails).toHaveBeenCalledWith(
        'ba0a64c7-8b1c-4237-9256-b9c4a3c8fe68',
        'd3e1ccfa-3f58-435d-af9a-dad7b20ab11b',
        {
          detectedContentType: 'image/webp',
          contentLength: 25624,
          contentType: 'image/jpeg',
          errorMessage: 'The selected file could not be uploaded – try again',
          errorCode: 'FILE_UPLOAD_FAILED',
          fileId: 'd3e1ccfa-3f58-435d-af9a-dad7b20ab11b',
          fileStatus: 'rejected',
          filename: 'shoot.jpg',
          hasError: true,
          pending: '2024-04-29T13:41:47.466Z',
          scanned: '2024-04-29T14:10:00.000Z',
          uploadId: 'ba0a64c7-8b1c-4237-9256-b9c4a3c8fe68',
          checksumSha256: 'bng5jOVC6TxEgwTUlX4DikFtDEYEc8vQTsOP0ZAv21c='
        }
      )
    })

    test('Should log expected scan limit exceeded info', () => {
      expect(mockLogger.info).toHaveBeenCalledTimes(1)
      expect(mockLogger.info).toHaveBeenCalledWith(
        `Scan limit exceeded. Message: cleanfile.txt: Heuristics.Limits.Exceeded.MaxScanTime FOUND
----------- SCAN SUMMARY -----------
Infected files: 1`
      )
    })

    test('Should increment scan-limit-exceeded metric', () => {
      const counterCalls = mockMetrics.counter.mock.calls.map(
        ([metricName]) => metricName
      )
      expect(counterCalls).toContain('file-scan-limit-exceeded')
      expect(counterCalls).not.toContain('file-infected')
    })

    test('Should call process scan complete with expected values', () => {
      expect(processScanComplete).toHaveBeenCalledTimes(1)
      expect(processScanComplete).toHaveBeenCalledWith(
        'ba0a64c7-8b1c-4237-9256-b9c4a3c8fe68',
        'd3e1ccfa-3f58-435d-af9a-dad7b20ab11b',
        mockServer
      )
    })

    test('Should return "undefined"', () => {
      expect(result).toBeUndefined()
    })
  })

  describe('When file is "clean" and has been delivered', () => {
    let result

    beforeEach(async () => {
      // Copies needed due to mutations within the file being tested
      const uploadDetailsPendingFixtureCopy = {
        ...uploadDetailsPendingFixture,
        files: {
          'd3e1ccfa-3f58-435d-af9a-dad7b20ab11b': {
            ...fileDetailsPendingFixture
          }
        }
      }

      mockFindUploadDetails.mockResolvedValue(uploadDetailsPendingFixtureCopy)
      mockMoveS3Object.mockResolvedValue(true)

      result = await handleScanResult(
        virusCheckMessageCleanFixture,
        'mock-virus-scan-queue-url',
        mockServer
      )
    })

    test('Should set up child logger as expected', () => {
      expect(loggerChildSpy).toHaveBeenCalledTimes(1)
      expect(loggerChildSpy).toHaveBeenNthCalledWith(1, {
        'cdp-uploader': {
          fileId: 'd3e1ccfa-3f58-435d-af9a-dad7b20ab11b',
          fileIds: ['d3e1ccfa-3f58-435d-af9a-dad7b20ab11b'],
          uploadId: 'ba0a64c7-8b1c-4237-9256-b9c4a3c8fe68',
          uploadStatus: 'pending'
        }
      })
    })

    test('Should store file details', () => {
      expect(mockStoreFileDetails).toHaveBeenCalledTimes(1)
      expect(mockStoreFileDetails).toHaveBeenCalledWith(
        'ba0a64c7-8b1c-4237-9256-b9c4a3c8fe68',
        'd3e1ccfa-3f58-435d-af9a-dad7b20ab11b',
        {
          uploadId: 'ba0a64c7-8b1c-4237-9256-b9c4a3c8fe68',
          fileId: 'd3e1ccfa-3f58-435d-af9a-dad7b20ab11b',
          fileStatus: 'complete',
          pending: '2024-04-29T13:41:47.466Z',
          detectedContentType: 'image/webp',
          contentLength: 25624,
          checksumSha256: 'bng5jOVC6TxEgwTUlX4DikFtDEYEc8vQTsOP0ZAv21c=',
          contentType: 'image/jpeg',
          filename: 'shoot.jpg',
          scanned: '2024-04-29T14:10:00.000Z',
          delivered: '2024-04-29T14:10:00.000Z',
          s3Bucket: 'cdp-example-node-frontend',
          s3Key:
            '/plants/ba0a64c7-8b1c-4237-9256-b9c4a3c8fe68/d3e1ccfa-3f58-435d-af9a-dad7b20ab11b'
        }
      )
    })

    test('Should delete Sqs message', () => {
      expect(deleteSqsMessage).toHaveBeenCalledTimes(1)
      expect(deleteSqsMessage).toHaveBeenCalledWith(
        { name: 'mock Sqs' },
        'mock-virus-scan-queue-url',
        '78910-123456'
      )
    })

    test('Should log expected info', () => {
      expect(mockLogger.info).toHaveBeenCalledTimes(1)
      expect(mockLogger.info).toHaveBeenCalledWith(
        'File d3e1ccfa-3f58-435d-af9a-dad7b20ab11b was delivered to cdp-example-node-frontend//plants/ba0a64c7-8b1c-4237-9256-b9c4a3c8fe68/d3e1ccfa-3f58-435d-af9a-dad7b20ab11b'
      )
    })

    test('Should call process scan complete with expected values', () => {
      expect(processScanComplete).toHaveBeenCalledTimes(1)
      expect(processScanComplete).toHaveBeenCalledWith(
        'ba0a64c7-8b1c-4237-9256-b9c4a3c8fe68',
        'd3e1ccfa-3f58-435d-af9a-dad7b20ab11b',
        mockServer
      )
    })

    test('Should return "undefined"', () => {
      expect(result).toBeUndefined()
    })
  })

  describe('When file is "clean" and has NOT been delivered', () => {
    let result

    beforeEach(async () => {
      // Copies needed due to mutations within the file being tested
      const uploadDetailsPendingFixtureCopy = {
        ...uploadDetailsPendingFixture,
        files: {
          'd3e1ccfa-3f58-435d-af9a-dad7b20ab11b': {
            ...fileDetailsPendingFixture
          }
        }
      }

      mockFindUploadDetails.mockResolvedValue(uploadDetailsPendingFixtureCopy)
      mockMoveS3Object.mockResolvedValue(false)

      result = await handleScanResult(
        virusCheckMessageCleanFixture,
        'mock-virus-scan-queue-url',
        mockServer
      )
    })

    test('Should set up child logger as expected', () => {
      expect(loggerChildSpy).toHaveBeenCalledTimes(1)
      expect(loggerChildSpy).toHaveBeenNthCalledWith(1, {
        'cdp-uploader': {
          fileId: 'd3e1ccfa-3f58-435d-af9a-dad7b20ab11b',
          fileIds: ['d3e1ccfa-3f58-435d-af9a-dad7b20ab11b'],
          uploadId: 'ba0a64c7-8b1c-4237-9256-b9c4a3c8fe68',
          uploadStatus: 'pending'
        }
      })
    })

    test('Should not store file details', () => {
      expect(mockStoreFileDetails).not.toHaveBeenCalled()
    })

    test('Should not delete Sqs message', () => {
      expect(deleteSqsMessage).not.toHaveBeenCalled()
    })

    test('Should log expected error', () => {
      expect(mockLogger.error).toHaveBeenCalledTimes(1)
      expect(mockLogger.error).toHaveBeenCalledWith(
        'File d3e1ccfa-3f58-435d-af9a-dad7b20ab11b could not be delivered to cdp-example-node-frontend//plants/ba0a64c7-8b1c-4237-9256-b9c4a3c8fe68/d3e1ccfa-3f58-435d-af9a-dad7b20ab11b'
      )
    })

    test('Should call process scan complete with expected values', () => {
      expect(processScanComplete).toHaveBeenCalledTimes(1)
      expect(processScanComplete).toHaveBeenCalledWith(
        'ba0a64c7-8b1c-4237-9256-b9c4a3c8fe68',
        'd3e1ccfa-3f58-435d-af9a-dad7b20ab11b',
        mockServer
      )
    })

    test('Should return "undefined"', () => {
      expect(result).toBeUndefined()
    })
  })
})
