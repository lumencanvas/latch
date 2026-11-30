import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'
import { thirdPartyLicenses } from './scripts/thirdPartyLicenses'

const licenses = thirdPartyLicenses(__dirname)

// https://vitejs.dev/config/
export default defineConfig({
  // Writes dist/web/THIRD_PARTY_LICENSES.txt (shown under Settings → About); workers are
  // separate Rollup builds, so they get the collector too.
  plugins: [vue(), ...licenses.plugins],
  worker: { plugins: licenses.workerPlugins },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src/renderer'),
      '@engine': resolve(__dirname, 'src/engine'),
      '@nodes': resolve(__dirname, 'src/nodes'),
      '@platform': resolve(__dirname, 'src/platform'),
      '@storage': resolve(__dirname, 'src/storage'),
      '@utils': resolve(__dirname, 'src/utils'),
    },
  },
  // Cross-origin isolation in dev + preview so SharedArrayBuffer (multi-threaded
  // WASM for transformers.js / ONNX Runtime) is available locally, matching the
  // netlify.toml production headers. "credentialless" keeps cross-origin model /
  // WASM fetches working without requiring CORP on those responses.
  server: {
    port: 5173,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  },
  preview: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  },
  // bellows-voice must not be pre-bundled: Vite would fold its own copy of
  // bellowsjs into it, and that copy can't see the kernel/plugin LATCH booted.
  optimizeDeps: {
    // @ffmpeg/ffmpeg builds its worker with new URL('./worker.js', import.meta.url): it must not be pre-bundled.
    exclude: ['bellows-voice', '@ffmpeg/ffmpeg', '@ffmpeg/util'],
  },
  build: {
    outDir: 'dist/web',
  },
})
