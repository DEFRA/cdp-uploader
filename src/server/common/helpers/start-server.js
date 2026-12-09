import { config } from '#/config/config.js'
import { createServer } from '#/server/index.js'
import { createLogger } from '#/server/common/helpers/logging/logger.js'
import { registerTempFileCleanup } from '#/server/common/helpers/temp-file-cleanup.js'

async function startServer() {
  try {
    const server = await createServer()
    await server.start()

    server.logger.info('Server started successfully')
    server.logger.info(
      `Access your frontend on http://localhost:${config.get('port')}`
    )
    registerTempFileCleanup(server)
    return server
  } catch (error) {
    const logger = createLogger()
    logger.info('Server failed to start :(')
    logger.error(error)
  }
}

export { startServer }
