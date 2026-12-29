// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { build, type Rolldown } from 'vite'
import type { Dependency } from 'rollup-plugin-license'
import { STANDARD_TEXT_FILES, formatThirdPartyLicenses, isLicenseAllowed } from '../../../scripts/thirdPartyLicenses'

/**
 * The app's code the native binary runs in QuickJS (native/crates/latch-code), each bundled into
 * one script with the libraries it loads, built here from an entry beside it: the CSV, XML and YAML
 * nodes' services/data/formats.ts (formats.js, for formats.rs), Schedule's cron patterns,
 * services/time/cron.ts and croner (cron.js, for cron.rs), LLM → JSON's shape checks
 * (structured.js, for llm_json.rs), an AI Endpoint's chat (ai_endpoint.js, for ai_endpoint.rs),
 * the three.js classes whose methods a script's scene objects have (three_classes.js, for
 * three.rs), three.js's OBJ, FBX and USD loaders (model_files.js, for model_files.rs), and what a voice
 * reads of a text (latch-host-voice's reading.js, for its reading.rs). A failure means the app's code or a library changed without its bundle: run
 * `npm run native:bundles` (this file with `-u`) and commit the result. The binary embeds the
 * bundles, so each carries its packages' licences, in the form the app's THIRD_PARTY_LICENSES.txt
 * has them (scripts/thirdPartyLicenses.ts).
 */
const ROOT = resolve(__dirname, '../../..')
const CRATES = resolve(ROOT, 'native/crates')

interface Bundle {
  /** The crate it's in: latch-code, unless it says. */
  crate?: string
  /** The entry beside the bundle, and the bundle. */
  entry: string
  out: string
  /** The IIFE's name. */
  name: string
  /** Minified: a big library whose code nobody reads here. */
  minify?: boolean
  /** What it holds and what runs it, for its header. */
  about: string[]
}

const BUNDLES: Bundle[] = [
  {
    entry: 'formats.entry.js',
    out: 'formats.js',
    name: 'latchFormats',
    about: ['src/renderer/services/data/formats.ts and the libraries it loads, bundled from formats.entry.js', 'for formats.rs, which the native binary embeds.'],
  },
  {
    entry: 'cron.entry.js',
    out: 'cron.js',
    name: 'latchCron',
    about: ['src/renderer/services/time/cron.ts and croner, bundled from cron.entry.js', 'for cron.rs, which the native binary embeds.'],
  },
  {
    entry: 'structured.entry.js',
    out: 'structured.js',
    name: 'latchStructured',
    about: ["LLM → JSON's shape (src/renderer/registry/ai/llm-json/shape.ts) and @hackbuild/structured's parseLooseJSON, bundled from structured.entry.js", 'for llm_json.rs, which the native binary embeds.'],
  },
  {
    entry: 'ai_endpoint.entry.js',
    out: 'ai_endpoint.js',
    name: 'latchAiEndpoint',
    about: ["An AI Endpoint's chat (src/renderer/services/connections/adapters/aiEndpointChat.ts and @hackbuild/chat's remote engines), bundled from ai_endpoint.entry.js", 'for ai_endpoint.rs, which the native binary embeds.'],
  },
  {
    entry: 'three_classes.entry.js',
    out: 'three_classes.js',
    name: 'latchThreeClasses',
    about: ["three.js's maths, its Object3D and its cameras, bundled from three_classes.entry.js", 'for three.rs, which the native binary embeds.'],
  },
  {
    entry: 'model_files.entry.js',
    out: 'model_files.js',
    name: 'latchModelFiles',
    minify: true,
    about: ["three.js's OBJ, FBX and USD loaders, bundled from model_files.entry.js", 'for model_files.rs, which the native binary embeds.'],
  },
  {
    crate: 'latch-host-voice',
    entry: 'reading.entry.js',
    out: 'reading.js',
    name: 'latchReading',
    about: ["@hackbuild/speak's cutting and cleaning of a text, and kokoro-js's phonemes (kokoro_text.js), bundled from reading.entry.js", 'for reading.rs, which the native binary embeds.'],
  },
]

const dirOf = (b: Bundle) => resolve(CRATES, b.crate ?? 'latch-code', 'src')

/** A bundled file's package, as rollup-plugin-license describes one: the nearest package.json above it that names one. */
function packageOf(file: string): Dependency | null {
  for (let dir = dirname(file); dir.includes('/node_modules/'); dir = dirname(dir)) {
    let pkg: Record<string, unknown>
    try {
      pkg = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'))
    } catch {
      continue
    }
    if (typeof pkg.name !== 'string') continue
    const read = (pattern: RegExp) => {
      const f = readdirSync(dir).find((n) => pattern.test(n))
      return f ? readFileSync(resolve(dir, f), 'utf8') : null
    }
    // "Name <mail> (url)", or { name }.
    const author = typeof pkg.author === 'string' ? { name: pkg.author.replace(/\s*[<(].*$/, '') } : (pkg.author as Dependency['author'])
    return {
      name: pkg.name,
      version: String(pkg.version ?? ''),
      license: typeof pkg.license === 'string' ? pkg.license : null,
      licenseText: read(/^licen[cs]e(\.(md|txt))?$/i),
      noticeText: read(/^notice(\.(md|txt))?$/i),
      author,
      repository: pkg.repository as Dependency['repository'],
      homepage: typeof pkg.homepage === 'string' ? pkg.homepage : null,
    } as Dependency
  }
  return null
}

async function bundle(b: Bundle): Promise<string> {
  const built = await build({
    configFile: false,
    logLevel: 'warn',
    root: ROOT,
    resolve: { alias: { '@': resolve(ROOT, 'src/renderer') } },
    // As the app's production build has it.
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      write: false,
      minify: b.minify ?? false,
      sourcemap: false,
      copyPublicDir: false,
      lib: { entry: resolve(dirOf(b), b.entry), formats: ['iife'], name: b.name, fileName: b.out.replace(/\.js$/, '') },
    },
  })
  const outputs = (Array.isArray(built) ? built : [built]) as Rolldown.RolldownOutput[]
  const chunks = outputs.flatMap((o) => o.output).filter((c): c is Rolldown.OutputChunk => c.type === 'chunk')
  if (chunks.length !== 1) throw new Error(`expected one chunk, got ${chunks.map((c) => c.fileName).join(', ')}`)
  const [chunk] = chunks
  const deps = chunk.moduleIds.filter((id) => id.includes('/node_modules/')).flatMap((id) => packageOf(id) ?? [])
  for (const d of deps) if (!isLicenseAllowed(d.license)) throw new Error(`${d.name} is ${d.license}: not shippable in LATCH`)
  const standard = Object.fromEntries(Object.entries(STANDARD_TEXT_FILES).map(([id, f]) => [id, readFileSync(resolve(ROOT, f), 'utf8')]))
  const notices = formatThirdPartyLicenses(deps, [], standard)
  if (notices.includes('*/')) throw new Error('a licence text would end the comment it goes in')
  const header = [
    'GENERATED by tests/unit/native/bundles.test.ts (`npm run native:bundles`): do not edit.',
    ...b.about,
    '',
    notices.trim(),
  ]
    .join('\n')
    .split('\n')
    .map((l) => (l ? ` * ${l}` : ' *'))
    .join('\n')
  return `/*\n${header}\n */\n${chunk.code}`
}

describe('native bundles', () => {
  for (const b of BUNDLES) {
    it(`${b.out} is its entry and libraries as installed`, async () => {
      await expect(await bundle(b)).toMatchFileSnapshot(resolve(dirOf(b), b.out))
    }, 60_000)
  }
})
