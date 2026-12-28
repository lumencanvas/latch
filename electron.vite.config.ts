import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'
import { noUnusedDracoFiles } from './scripts/dracoFiles'
import { noUsageReports, REPORTING } from './scripts/noUsageReports'
import { pinnedFiles, RESOLVE_CONDITIONS } from './scripts/pinnedFiles'
import { thirdPartyLicenses } from './scripts/thirdPartyLicenses'

const licenses = thirdPartyLicenses(__dirname)

export default defineConfig({
  // electron-vite 5+ externalizes package.json `dependencies` by default
  // (build.externalizeDeps). Main/preload only import `electron`, node builtins and
  // the devDependency @electron-toolkit/utils (bundled), so the packaged app ships
  // no node_modules at all (see forge.config.ts `ignore`).
  main: {
    build: {
      outDir: 'dist-electron/main',
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
        },
      },
    },
  },
  preload: {
    // Sandboxed preloads must be a single CommonJS file that only requires 'electron'.
    build: {
      outDir: 'dist-electron/preload',
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/preload.ts'),
        },
        output: {
          format: 'cjs',
          entryFileNames: '[name].cjs',
        },
      },
    },
  },
  renderer: {
    optimizeDeps: { exclude: ['bellows-voice', '@ffmpeg/ffmpeg', '@ffmpeg/util', ...REPORTING] }, // see vite.config.ts
    root: resolve(__dirname, 'src/renderer'),
    publicDir: resolve(__dirname, 'public'),
    plugins: [
      vue(),
      noUnusedDracoFiles(),
      noUsageReports(),
      ...licenses.plugins, // THIRD_PARTY_LICENSES.txt, see vite.config.ts
      pinnedFiles(__dirname), // the runtimes and models a browser downloads
    ],
    worker: { plugins: () => [...licenses.workerPlugins(), noUsageReports()] }, // see vite.config.ts
    // Same cross-origin isolation as vite.config.ts / netlify.toml (and the app://
    // protocol in production) so `electron-vite dev` matches the packaged app.
    server: {
      headers: {
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'credentialless',
      },
    },
    resolve: {
      conditions: RESOLVE_CONDITIONS,
      alias: {
        '@': resolve(__dirname, 'src/renderer'),
        '@latch/engine-ts': resolve(__dirname, 'packages/engine-ts/src'),
        '@engine': resolve(__dirname, 'src/engine'),
        '@nodes': resolve(__dirname, 'src/nodes'),
        '@platform': resolve(__dirname, 'src/platform'),
        '@storage': resolve(__dirname, 'src/storage'),
        '@utils': resolve(__dirname, 'src/utils'),
      },
    },
    build: {
      outDir: resolve(__dirname, 'dist-electron/renderer'),
      minify: true, // as the web build is; electron-vite leaves it off
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
        },
      },
    },
  },
})
