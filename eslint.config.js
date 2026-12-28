// ESLint 10 flat config (was .eslintrc.cjs on ESLint 8, end of life). Same rules as before:
// eslint:recommended + typescript-eslint recommended + vue3 recommended, with the project's tweaks.
import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import pluginVue from 'eslint-plugin-vue'
import globals from 'globals'

const production = process.env.NODE_ENV === 'production'

export default tseslint.config(
  {
    // public/vendor holds third-party builds (opencv.js, minified emscripten/UMD) served verbatim.
    // src/renderer/data/holiday/*.js are Function node bodies (read as text), not modules.
    ignores: ['src/renderer/data/holiday', 'dist', 'dist-electron', 'out', 'node_modules', '**/*.config.ts', 'public/vendor', 'src/renderer/vendor', 'public/webmcp/widget.js', 'public/coi-serviceworker.min.js', 'coverage', 'native/target', 'native/third_party', 'src/renderer/engine/hybrid/pkg', 'native/crates/latch-code/src/formats.js', 'native/crates/latch-code/src/cron.js', 'native/crates/latch-code/src/structured.js', 'native/crates/latch-code/src/ai_endpoint.js', 'native/crates/latch-code/src/three_classes.js', 'native/crates/latch-code/src/model_files.js', 'native/crates/latch-host-voice/src/reading.js'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/recommended'],
  {
    files: ['**/*.vue'],
    languageOptions: {
      parserOptions: { parser: tseslint.parser, ecmaVersion: 'latest', sourceType: 'module' },
    },
  },
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node, ...globals.es2021 },
    },
    rules: {
      // TypeScript
      // caughtErrors: 'none' keeps v7's behaviour (an unused `catch (e)` is fine).
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',

      // Vue
      'vue/multi-word-component-names': 'off',
      'vue/require-default-prop': 'off',
      'vue/no-v-html': 'off',

      // General
      'no-console': production ? 'warn' : 'off',
      'no-debugger': production ? 'error' : 'off',
    },
  },
  {
    // A browser's own box stops the frames and the sound until it's answered: `ask()` (services/ask.ts).
    files: ['src/**/*.{ts,vue}', 'packages/**/*.ts'],
    rules: { 'no-alert': 'error' },
  },
  {
    // The TypeScript engine's nodes are a package the app fetches only when an engine needs one: an
    // import anywhere else would put them all in the first download.
    files: ['src/**/*.{ts,vue}'],
    ignores: ['src/renderer/engine/tsNodes.ts', '**/*.test.ts', '**/*.vectors.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['@latch/engine-ts', '@latch/engine-ts/*', '**/packages/engine-ts/**'], message: 'Only engine/tsNodes.ts imports the TypeScript engine. Move what the app shares with it to src/renderer.' }] }],
    },
  },
  {
    // An engine is handed the app it runs in (engine/app.ts), so it can run a flow in another one.
    files: ['src/renderer/engine/*.ts', 'src/renderer/engine/hybrid/*.ts'],
    ignores: ['src/renderer/engine/connection.ts'], // a node's connection, looked up in the app's
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', { patterns: [{ group: ['@/stores/*', '@/components/*', '@/composables/*', '@/views/*'], allowTypeImports: true, message: 'The engine is handed what it needs of the app: add it to EngineApp (engine/app.ts).' }] }],
    },
  },
  {
    // opencv.worker.ts is a CLASSIC worker: it relies on `importScripts()` to load opencv.js. A
    // single ES `import`/`export` makes Vite emit it as a MODULE worker, which silently drops
    // `importScripts` and breaks it at runtime. Forbid module syntax here.
    files: ['**/opencv.worker.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: 'ImportDeclaration', message: 'opencv.worker.ts is a classic worker — no ES imports (would break importScripts). Inline the code instead.' },
        { selector: 'ExportNamedDeclaration', message: 'opencv.worker.ts is a classic worker — no ES exports (would make it a module worker).' },
        { selector: 'ExportDefaultDeclaration', message: 'opencv.worker.ts is a classic worker — no ES exports (would make it a module worker).' },
      ],
    },
  },
)
