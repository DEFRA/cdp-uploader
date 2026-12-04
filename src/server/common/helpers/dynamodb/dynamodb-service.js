import {
  DynamoDBDocumentClient,
  GetCommand,
  UpdateCommand
} from '@aws-sdk/lib-dynamodb'

export class DynamoDbService {
  constructor(client, tableName, ttlMillis) {
    const translateConfig = {
      marshallOptions: {
        removeUndefinedValues: true
      }
    }

    this.client = DynamoDBDocumentClient.from(client, translateConfig)
    this.tableName = tableName
    this.ttlMillis = ttlMillis
  }

  async findUploadDetails(uploadId) {
    const getCommand = new GetCommand({
      TableName: this.tableName,
      Key: { id: uploadId },
      ConsistentRead: true
    })

    const response = await this.client.send(getCommand)

    if (response.Item) {
      response.Item.uploadId = uploadId
    }

    return response.Item
  }

  async storeUploadDetails(uploadDetails) {
    const expiresAt = Math.floor((Date.now() + this.ttlMillis) / 1000)

    const expressionAttributeNames = {
      '#files': 'files',
      '#expiresAt': 'expiresAt'
    }

    const expressionAttributeValues = {
      ':empty': {},
      ':expiresAt': expiresAt
    }

    const updates = [
      '#files = if_not_exists(#files, :empty)',
      '#expiresAt = if_not_exists(#expiresAt, :expiresAt)'
    ]

    Object.entries(uploadDetails)
      .filter(
        ([key]) => !['id', 'uploadId', 'files', 'expiresAt'].includes(key)
      )
      .forEach(([key, value], index) => {
        const name = `#field${index}`
        const val = `:value${index}`

        expressionAttributeNames[name] = key
        expressionAttributeValues[val] = value

        updates.push(`${name} = ${val}`)
      })

    const updateCommand = new UpdateCommand({
      TableName: this.tableName,
      Key: { id: uploadDetails.uploadId },
      UpdateExpression: `SET ${updates.join(', ')}`,
      ExpressionAttributeNames: expressionAttributeNames,
      ExpressionAttributeValues: expressionAttributeValues,
      ReturnValues: 'ALL_NEW'
    })

    const response = await this.client.send(updateCommand)

    return response.Attributes
  }

  async storeFileDetails(uploadId, fileId, fileDetails) {
    const expiresAt = Math.floor((Date.now() + this.ttlMillis) / 1000)

    const updateCommand = new UpdateCommand({
      TableName: this.tableName,
      Key: { id: uploadId },
      UpdateExpression:
        'SET #files.#fileId = :fileDetails, #expiresAt = :expiresAt',
      ExpressionAttributeNames: {
        '#files': 'files',
        '#fileId': fileId,
        '#expiresAt': 'expiresAt'
      },
      ExpressionAttributeValues: {
        ':fileDetails': fileDetails,
        ':expiresAt': expiresAt
      },
      ReturnValues: 'ALL_NEW'
    })

    const updateResponse = await this.client.send(updateCommand)

    return { uploadId, ...updateResponse.Attributes }
  }
}
