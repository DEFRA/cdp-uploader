import { SQSClient } from '@aws-sdk/client-sqs'
import { config } from '~/src/config/config.js'

const sqsClient = {
  plugin: {
    name: 'sqsClient',
    version: '0.1.0',
    register(server) {
      const sqsClient = new SQSClient({
        region: config.get('aws.region'),
        endpoint: config.get('aws.sqs.endpoint')
      })

      server.decorate('server', 'sqs', sqsClient)

      server.events.on('stop', () => {
        server.logger.info(`Closing sqs client`)
        sqsClient.destroy()
      })
    }
  }
}

export { sqsClient }
