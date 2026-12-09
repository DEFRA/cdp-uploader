import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  base: '/public/',
  build: {
    outDir: '.public',
    manifest: true,
    rolldownOptions: {
      input: {
        application: 'src/client/javascripts/application.js'
      }
    },
    sourcemap: true
  },
  resolve: {
    alias: {
      '#': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  server: {}
})
