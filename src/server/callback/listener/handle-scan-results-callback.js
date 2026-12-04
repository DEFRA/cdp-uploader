import fetch from 'node-fetch'

import { toScanResultResponse } from '~/src/server/common/helpers/scan-result-response.js'
import { deleteSqsMessage } from '~/src/server/common/helpers/sqs/delete-sqs-message.js'
import { createUploadLogger } from '~/src/server/common/helpers/logging/logger.js'

async function handleScanResultsCallback(message, callbackQueueUrl, server) {
  const { dynamoDb, sqs, logger } = server
  const receiptHandle = message.ReceiptHandle
  const payload = JSON.parse(message.Body)
  const uploadId = payload.uploadId
  const uploadDetails = await dynamoDb.findUploadDetails(uploadId)

  const uploadLogger = createUploadLogger(logger, uploadDetails)

  if (!uploadDetails) {
    await deleteSqsMessage(sqs, callbackQueueUrl, receiptHandle)
    uploadLogger.error(`uploadId ${uploadId} not found. Deleting SQS message`)
    return
  }

  if (uploadDetails.acknowledged) {
    // Duplicate SQS message so don't attempt callback
    await deleteSqsMessage(sqs, callbackQueueUrl, receiptHandle)
    uploadLogger.warn(`Duplicate SQS message - callback already acknowledged`)
    return
  }

  if (!uploadDetails.acknowledged) {
    const scanResultResponse = toScanResultResponse(uploadDetails, false)
    const url = uploadDetails.request.callback
    uploadLogger.debug({ uploadDetails }, `Requesting callback to ${url}`)
    const response = await fetchCallback(url, scanResultResponse, uploadLogger)

    if (response?.ok) {
      await deleteSqsMessage(sqs, callbackQueueUrl, receiptHandle)
      uploadDetails.acknowledged = new Date().toISOString()
      await dynamoDb.storeUploadDetails(uploadDetails)
      uploadLogger.info(`Callback to ${url} successful`)
    } else {
      uploadLogger.error(
        `Failed to trigger callback ${url}, ${response?.status}`
      )
    }
  }
}

async function fetchCallback(url, scanResultResponse, uploadLogger) {
  let response
  try {
    response = await fetch(url, {
      method: 'post',
      body: JSON.stringify(scanResultResponse),
      headers: { 'Content-Type': 'application/json' }
    })
  } catch (error) {
    uploadLogger.error(error, `Could not make callback. Error: ${error}`)
  }
  return response
}

export { handleScanResultsCallback }
