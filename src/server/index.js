import path from 'node:path'
import hapi from '@hapi/hapi'
import { metrics } from '@defra/cdp-metrics'

import { config } from '#/config/config.js'
import { router } from '#/server/router.js'
import { catchAll } from '#/server/common/helpers/errors.js'
import { failAction } from '#/server/common/helpers/fail-action.js'
import {
  downloadRequestsListener,
  mockClamavListener,
  scanResultCallbackListener,
  scanResultListener
} from '#/server/common/helpers/sqs/sqs-listener.js'
import { secureContext } from '#/server/common/helpers/secure-context/index.js'
import { requestLogger } from '#/server/common/helpers/logging/request-logger.js'
import { s3Client } from '#/server/common/helpers/s3/s3-client.js'
import { sqsClient } from '#/server/common/helpers/sqs/sqs-client.js'
import { pulse } from '#/server/common/helpers/pulse.js'
import { setupProxy } from '#/server/common/helpers/setup-proxy.js'
import HapiSwagger from 'hapi-swagger'
import Vision from '@hapi/vision'
import { swaggerOptions } from '#/server/swagger-options.js'
import { dynamoDb } from '#/server/common/helpers/dynamodb/dynamodb.js'

const isProduction = config.get('isProduction')

export async function createServer() {
  setupProxy()

  const server = hapi.server({
    port: config.get('port'),
    routes: {
      validate: {
        options: {
          abortEarly: false
        },
        failAction
      },
      files: {
        relativeTo: path.resolve(config.get('root'), '.public')
      },
      security: {
        hsts: {
          maxAge: 31536000,
          includeSubDomains: true,
          preload: false
        },
        xss: 'enabled',
        noSniff: true,
        xframe: true
      }
    },
    router: {
      stripTrailingSlash: true
    }
  })

  await server.register([requestLogger])

  if (isProduction) {
    await server.register(secureContext)
  }

  server.ext('onRequest', (request, h) => {
    if (request.headers?.cookie) {
      // spaces in cookies can cause invalid cookie issues so ignoring on all endpoints instead of looking
      // at request.path
      delete request.headers.cookie
    }
    return h.continue
  })

  await server.register([
    Vision,
    {
      plugin: HapiSwagger,
      options: swaggerOptions
    },
    metrics,
    pulse,
    dynamoDb,
    s3Client,
    sqsClient,
    router,
    scanResultListener,
    scanResultCallbackListener,
    downloadRequestsListener
  ])

  // Local development & testing only
  if (!isProduction && config.get('mockVirusScanEnabled')) {
    await server.register(mockClamavListener)
  }

  server.ext('onPreResponse', catchAll)

  return server
}
