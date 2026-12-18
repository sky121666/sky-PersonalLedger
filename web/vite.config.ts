import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import ui from '@nuxt/ui/vite'
import { nuxtUIOptions } from './nuxt-ui.config.ts'
import { fileURLToPath, URL } from 'node:url'

const backendTarget = 'http://127.0.0.1:30551'
let buildBase = '/'

export default defineConfig({
  // Support custom base path via environment variable
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [
    vue(),
    tailwindcss(),
    ui(nuxtUIOptions),
    {
      name: 'single-demo',
      apply: 'serve',
      enforce: 'post',
      config({ server }, { isPreview }) {
        if (isPreview || server?.port !== 30550 || server.host !== '127.0.0.1' ||
          server.strictPort !== true || server.hmr === false) {
          throw new Error('Use the existing Demo at http://127.0.0.1:30550 with HMR.')
        }
      },
    },
    {
      name: 'record-loading-base',
      apply: 'build',
      configResolved(config) { buildBase = config.base },
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: '.vite/loading.json', source: JSON.stringify({ base: buildBase }) })
      }
    }
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  // The repository keeps old standalone prototypes on disk. They are not app
  // entries; including them in dependency discovery breaks the dev optimizer.
  optimizeDeps: {
    entries: ['index.html'],
  },
  build: {
    target: ['chrome111', 'firefox128', 'safari16.4'],
    manifest: true,
    reportCompressedSize: false,
    // Shared code stays reusable; route-specific code remains lazy.
    rolldownOptions: {
      output: {
        chunkFileNames: 'assets/[name]-[hash].js',
        codeSplitting: {
          groups: [
            { name: 'ui-icons', test: /[\\/]@lucide[\\/]vue[\\/]/, minShareCount: 2, priority: 110 },
            { name: 'vue-core', test: /[\\/]node_modules[\\/](vue|@vue|vue-router|pinia)[\\/]/, minShareCount: 2, priority: 108 },
            { name: 'ui-kit', test: /[\\/]node_modules[\\/](@nuxt[\\/]ui|reka-ui|tailwind-variants|motion-v|@vueuse)[\\/]/, minShareCount: 2, priority: 106 },
            { name: 'data-vendor', test: /[\\/]node_modules[\\/](@tanstack|axios|zod|dayjs)[\\/]/, minShareCount: 2, priority: 104 },
            { name: 'vendor', test: /node_modules/, minShareCount: 2, priority: 100 },
            {
              name: 'ui-shared',
              test: /[\\/]src[\\/](components|utils|api|composables)[\\/]/,
              minShareCount: 2,
              priority: 80
            }
          ]
        }
      }
    }
  },
  server: {
    host: '127.0.0.1',
    port: 30550,
    strictPort: true,
    watch: {
      ...(process.env.LEDGER_DEV_POLLING === '1' ? { usePolling: true, interval: 500 } : {}),
      ignored: ['**/output/**', '**/test-results*/**', '**/playwright-report/**'],
    },
    proxy: {
      '/api': {
        target: backendTarget,
        // Keep the browser Host aligned with Origin for cookie-session CSRF checks.
        changeOrigin: false
      },
      '/uploads': {
        target: backendTarget,
        changeOrigin: false
      }
    }
  }
})
