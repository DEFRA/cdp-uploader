import { defineConfig, mergeConfig } from 'vitest/config'
import vitestConfig from './vitest.config.js'

export default mergeConfig(
  vitestConfig,
  defineConfig({
    test: {
      include: ['src/**/uploader.e2e.js']
    }
  })
)
