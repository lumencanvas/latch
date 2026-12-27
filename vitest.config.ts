import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'

export default defineConfig({
  plugins: [vue()],
  test: {
    globals: true,
    environment: 'happy-dom',
    setupFiles: ['./tests/setup.ts'],
    // bellows-voice through vite, so its own `bellowsjs` is the one a test mocks: the vector
    // recorders give each story a fresh bellowsjs, which the voice must register on and read.
    server: { deps: { inline: ['bellows-voice'] } },
    // Central suites under tests/unit, PLUS co-located node tests next to their node.ts
    // (registry/<cat>/<id>/node.test.ts) so a hand-authored node ships with its own test.
    include: [
      'tests/unit/**/*.{test,spec}.{js,ts}',
      'src/renderer/registry/**/*.{test,spec}.ts',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['src/**/*.{ts,vue}'],
      exclude: ['src/main/**', 'src/**/*.d.ts'],
    },
  },
  resolve: {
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
})
