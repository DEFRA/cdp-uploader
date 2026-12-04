import { config } from '~/src/config/config.js'

import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDbService } from '~/src/server/common/helpers/dynamodb/dynamodb-service.js'

export const dynamoDb = {
  plugin: {
    name: 'dynamoDbService',
    version: '0.1.0',
    register(server, options) {
      const client = new DynamoDBClient(options.clientOptions ?? {})

      const dbService = new DynamoDbService(
        client,
        options.tableName,
        options.ttl
      )

      server.decorate('request', 'dynamoDb', dbService)
      server.decorate('server', 'dynamoDb', dbService)

      server.events.on('stop', () => {
        server.logger.info(`Closing DynamoDB client`)
        client.destroy()
      })
    }
  },
  options: {
    clientOptions: {
      region: config.get('aws.region'),
      endpoint: config.get('aws.dynamoDb.endpoint')
    },
    tableName: config.get('aws.dynamoDb.session.tableName'),
    ttl: config.get('aws.dynamoDb.session.ttl')
  }
}

// this.tableName = options.tableName
// this.defaultTtl = options.ttlInMillis ?? 3600_000 // 1 hour default
// this.logger = options.logger
// this.client = new DynamoDBClient(options.clientOptions ?? {})
// this.isTableActive = false
// this.consistentReads = options.consistentReads ?? true
// provider: {
//   constructor: CatboxDynamoDB,
//     options: {
//     tableName: 'test-session-cache',
//       ttl: 60 * 1000,
//       clientOptions: {
//       endpoint: 'http://127.0.0.1:4566', // localstack endpoint
//         region: 'eu-west-2'
//     },
//     logger
//   }
// }
