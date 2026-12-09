import { beforeEach, describe, expect, test, vi } from 'vitest'

import { Upload } from '@aws-sdk/lib-storage'
import { uploadFile } from '#/server/upload-and-scan/helpers/upload-file.js'
import { findS3ContentLength } from '#/server/common/helpers/s3/find-s3-content-length.js'

vi.mock('@aws-sdk/lib-storage', () => ({
  Upload: vi.fn(function (options) {
    // @ts-ignore
    const body = options.params.Body

    return {
      done: () =>
        new Promise((resolve, reject) => {
          body.once('error', reject)
          body.once('finish', () =>
            resolve({ ChecksumSHA256: 'fake-checksum' })
          )
        })
    }
  })
}))

vi.mock('file-type', () => ({
  fileTypeFromBuffer: vi.fn().mockResolvedValue({ mime: 'text/plain' })
}))

vi.mock('#/server/common/helpers/s3/find-s3-content-length.js', () => ({
  findS3ContentLength: vi.fn().mockResolvedValue(999)
}))

// A minimal fake of the readable file stream uploadFile expects: enough to
// register/trigger handlers by hand, without any real Node stream machinery.
function createFakeFileStream() {
  const handlers = {}
  return {
    on: vi.fn((event, cb) => {
      handlers[event] = cb
    }),
    pause: vi.fn(),
    resume: vi.fn(),
    emit: (event, ...args) => handlers[event]?.(...args)
  }
}

describe('#uploadFile', () => {
  const mockS3Client = {}
  const metadata = { contentType: 'text/plain' }
  const fileLogger = {
    error: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    warn: vi.fn()
  }

  const mockUpload = vi.mocked(Upload)

  beforeEach(() => {
    vi.clearAllMocks()
  })

  test('does not throw when contentLength is missing (null)', async () => {
    const fileStream = createFakeFileStream()

    const promise = uploadFile(
      mockS3Client,
      'bucket',
      'key',
      fileStream,
      null,
      metadata,
      fileLogger
    )
    fileStream.emit('end')

    await expect(promise).resolves.toMatchObject({ fileLength: 999 })
  })

  test('sends ContentLength as a number, not a string, when it is known', async () => {
    const fileStream = createFakeFileStream()

    const promise = uploadFile(
      mockS3Client,
      'bucket',
      'key',
      fileStream,
      12345,
      metadata,
      fileLogger
    )
    fileStream.emit('end')
    await promise

    const { ContentLength } = mockUpload.mock.calls[0][0].params
    expect(ContentLength).toBe(12345)
    expect(typeof ContentLength).toBe('number')
  })

  test('propagates a source stream error instead of hanging forever', async () => {
    const fileStream = createFakeFileStream()

    const promise = uploadFile(
      mockS3Client,
      'bucket',
      'key',
      fileStream,
      null,
      metadata,
      fileLogger
    )

    fileStream.emit('error', new Error('boom'))

    await expect(promise).rejects.toThrow('boom')
  })

  test('falls back to the reported content length when HeadObject cannot verify it, without an extra warning', async () => {
    vi.mocked(findS3ContentLength).mockResolvedValueOnce(null)
    const fileStream = createFakeFileStream()

    const promise = uploadFile(
      mockS3Client,
      'bucket',
      'key',
      fileStream,
      12345,
      metadata,
      fileLogger
    )
    fileStream.emit('end')

    await expect(promise).resolves.toMatchObject({ fileLength: 12345 })
    expect(fileLogger.warn).not.toHaveBeenCalled()
  })

  test('warns when neither HeadObject nor the upload-time value has a content length', async () => {
    vi.mocked(findS3ContentLength).mockResolvedValueOnce(null)
    const fileStream = createFakeFileStream()

    const promise = uploadFile(
      mockS3Client,
      'bucket',
      'key',
      fileStream,
      null,
      metadata,
      fileLogger
    )
    fileStream.emit('end')

    await expect(promise).resolves.toMatchObject({ fileLength: null })
    expect(fileLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Unable to determine content length')
    )
  })

  test('warns but trusts the S3-verified length when it disagrees with the reported length', async () => {
    vi.mocked(findS3ContentLength).mockResolvedValueOnce(999)
    const fileStream = createFakeFileStream()

    const promise = uploadFile(
      mockS3Client,
      'bucket',
      'key',
      fileStream,
      12345,
      metadata,
      fileLogger
    )
    fileStream.emit('end')

    await expect(promise).resolves.toMatchObject({ fileLength: 999 })
    expect(fileLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Content length mismatch')
    )
  })

  test('does not warn when the S3-verified length matches the reported length', async () => {
    vi.mocked(findS3ContentLength).mockResolvedValueOnce(12345)
    const fileStream = createFakeFileStream()

    const promise = uploadFile(
      mockS3Client,
      'bucket',
      'key',
      fileStream,
      12345,
      metadata,
      fileLogger
    )
    fileStream.emit('end')

    await expect(promise).resolves.toMatchObject({ fileLength: 12345 })
    expect(fileLogger.warn).not.toHaveBeenCalled()
  })
})
