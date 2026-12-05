#!/usr/bin/env node
/**
 * Copies Live2D's Cubism Web Framework into LATCH (the Live2D node's renderer).
 *
 *   git clone --depth 1 --branch 5-r.4 https://github.com/Live2D/CubismWebFramework /tmp/cwf
 *   node scripts/vendor-cubism-framework.mjs /tmp/cwf 5-r.4
 *
 * - `src/**` → `src/renderer/vendor/cubism-framework/`, each file as it is upstream with one line
 *   added on top, `// @ts-nocheck`: upstream checks it with its own settings (not `strict`), and
 *   LATCH's would report hundreds of errors in code we don't change.
 * - `Shaders/WebGL/*`, when the tag has them (5-r.5-beta.3 on), →
 *   `public/vendor/live2d/framework-<tag>/shaders/WebGL/` (that renderer fetches them).
 * - `LICENSE.md` beside both.
 *
 * Cubism Core (`live2dcubismcore.min.js`) isn't in that repository: it comes from Live2D's CDN and is
 * kept in `public/vendor/live2d/core/`. See `src/renderer/vendor/cubism-framework/README.md`.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const [from, tag] = process.argv.slice(2)
if (!from || !tag || !existsSync(join(from, 'src', 'live2dcubismframework.ts'))) {
  console.error(
    'usage: node scripts/vendor-cubism-framework.mjs <CubismWebFramework checkout> <tag>'
  )
  process.exit(1)
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const srcOut = join(root, 'src/renderer/vendor/cubism-framework')
const shadersOut = join(root, `public/vendor/live2d/framework-${tag}/shaders/WebGL`)
const HEADER = '// @ts-nocheck\n'

const walk = (dir) =>
  readdirSync(dir).flatMap((n) =>
    statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]
  )

// Keep our own files (README, tsconfig); replace upstream's.
for (const n of existsSync(srcOut) ? readdirSync(srcOut) : []) {
  if (n !== 'README.md' && n !== 'tsconfig.json') rmSync(join(srcOut, n), { recursive: true })
}
let count = 0
for (const file of walk(join(from, 'src'))) {
  if (!file.endsWith('.ts')) continue
  const out = join(srcOut, relative(join(from, 'src'), file))
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, HEADER + readFileSync(file, 'utf8'))
  count++
}
cpSync(join(from, 'LICENSE.md'), join(srcOut, 'LICENSE.md'))

// From 5-r.5-beta.3 the WebGL shaders are files the renderer fetches; before, they're in the code.
const hasShaders = existsSync(join(from, 'Shaders/WebGL'))
if (hasShaders) {
  rmSync(shadersOut, { recursive: true, force: true })
  mkdirSync(shadersOut, { recursive: true })
  cpSync(join(from, 'Shaders/WebGL'), shadersOut, { recursive: true })
  cpSync(join(from, 'LICENSE.md'), join(shadersOut, '../../LICENSE.md'))
}

console.log(
  `Cubism Web Framework ${tag}: ${count} files → ${relative(root, srcOut)}${hasShaders ? `, shaders → ${relative(root, shadersOut)}` : ''}`
)
