import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'
import { noUnusedDracoFiles } from './scripts/dracoFiles'
import { llmReference } from './scripts/llmReference'
import { noUsageReports, REPORTING } from './scripts/noUsageReports'
import { RESOLVE_CONDITIONS } from './scripts/pinnedFiles'
import { thirdPartyLicenses } from './scripts/thirdPartyLicenses'

const RELEASES = 'https://github.com/lumencanvas/latch/releases'
const playerProxy = (own?: string) => ({
  '/player/': {
    target: own ?? RELEASES,
    changeOrigin: true,
    followRedirects: true,
    rewrite: (path: string) => path.replace('/player/latest', own ? '/player-parts.json' : '/latest/download/player-parts.json')
      .replace(/^\/player\/(v[\d.]+)\//, own ? '/' : '/download/$1/'),
  },
})

const licenses = thirdPartyLicenses(import.meta.dirname)

// https://vitejs.dev/config/
export default defineConfig({
  // Writes dist/web/THIRD_PARTY_LICENSES.txt (shown under Settings → About); workers are
  // separate Rollup builds, so they get the collector too, and MediaPipe's reports stay off there.
  plugins: [vue(), noUnusedDracoFiles(), noUsageReports(), llmReference(import.meta.dirname), ...licenses.plugins],
  worker: { plugins: () => [...licenses.workerPlugins(), noUsageReports()] },
  resolve: {
    conditions: RESOLVE_CONDITIONS,
    alias: {
      '@': resolve(import.meta.dirname, 'src/renderer'),
      '@latch/engine-ts': resolve(import.meta.dirname, 'packages/engine-ts/src'),
      '@engine': resolve(import.meta.dirname, 'src/engine'),
      '@nodes': resolve(import.meta.dirname, 'src/nodes'),
      '@platform': resolve(import.meta.dirname, 'src/platform'),
      '@storage': resolve(import.meta.dirname, 'src/storage'),
      '@utils': resolve(import.meta.dirname, 'src/utils'),
    },
  },
  // Cross-origin isolation in dev + preview so SharedArrayBuffer (multi-threaded
  // WASM for transformers.js / ONNX Runtime) is available locally, matching the
  // netlify.toml production headers. "credentialless" keeps cross-origin model /
  // WASM fetches working without requiring CORP on those responses.
  server: {
    port: 5173,
    // Built or recorded beside the source: a build of the desktop app reloaded the page being worked on.
    // Export App's player, which the site hands on from the releases (netlify/edge-functions/player.ts).
    // LATCH_PLAYER_URL is where to find parts packed here instead (scripts/pack-player.mjs).
    proxy: playerProxy(process.env.LATCH_PLAYER_URL),
    watch: { ignored: ['**/dist/**', '**/dist-electron/**', '**/native/target/**', '**/native/vectors/**'] },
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
    exclude: ['bellows-voice', '@ffmpeg/ffmpeg', '@ffmpeg/util', ...REPORTING],
  },
  build: {
    outDir: 'dist/web',
  },
})
