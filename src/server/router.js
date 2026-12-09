import inert from '@hapi/inert'

import { health } from '#/server/health/index.js'
import { status } from '#/server/status/index.js'
import { initiate } from '#/server/initiate/index.js'
import { uploadAndScan } from '#/server/upload-and-scan/index.js'

/**
 * @satisfies {ServerRegisterPluginObject<void>}
 */
export const router = {
  plugin: {
    name: 'router',
    async register(server) {
      await server.register([inert])
      await server.register([health, initiate, status, uploadAndScan])
    }
  }
}

/**
 * @import { ServerRegisterPluginObject } from '@hapi/hapi'
 */
