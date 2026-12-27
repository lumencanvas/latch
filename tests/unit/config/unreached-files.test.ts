/**
 * Every source file is one the app can load. A file only its own test imports looks alive and isn't:
 * seven nodes once had a second, older copy here that the tests checked and nobody ran.
 */
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const ROOT = resolve(__dirname, '../../..')

/** Where loading starts. */
const ENTRIES = ['src/renderer/main.ts', 'src/main/index.ts', 'src/main/preload.ts', 'packages/engine-ts/src/index.ts', 'vite.config.ts']

/** Files the app doesn't load, and who does. */
const NOT_THE_APP: Record<string, string> = {
  'src/renderer/dev/fxCheck.ts': 'by hand, in the browser console, to look at every effect',
  'src/renderer/registry/audio/bellows-fx/fxVectors.ts': "the effects' node.vectors.ts",
  'src/renderer/utils/llmReference.ts': 'npm run docs:llm',
  'src/renderer/utils/nodeDocs.ts': 'npm run docs:nodes',
}

const isTest = (f: string) => /\.test\.ts$|\.vectors\.ts$|\/testing\//.test(f)
const files = [...['src', 'packages'].flatMap((d) => readdirSync(join(ROOT, d), { recursive: true, encoding: 'utf8' }).map((f) => `${d}/${f.replaceAll('\\', '/')}`)), 'vite.config.ts']
  .filter((f) => /\.(ts|vue|m?js)$/.test(f) && !/\.d\.ts$|\/(vendor|node_modules|dist|pkg)\//.test(f))
const known = new Set(files)

const ALIASES: [string, string][] = [['@/', 'src/renderer/'], ['@latch/engine-ts/', 'packages/engine-ts/src/']]
const at = (from: string, path: string) => relative(ROOT, resolve(ROOT, dirname(from), path)).replaceAll('\\', '/')

function find(from: string, spec: string): string | undefined {
  const path = spec.replace(/\?.*$/, '')
  const alias = ALIASES.find(([a]) => path.startsWith(a))
  if (!alias && !path.startsWith('.')) return
  const base = alias ? alias[1] + path.slice(alias[0].length) : at(from, path)
  return [base, `${base}.ts`, `${base}.vue`, `${base}.js`, `${base}/index.ts`].find((f) => known.has(f))
}

/** `./**\/node.ts` and the like, as Vite reads them. */
function matcher(from: string, glob: string): RegExp {
  const fixed = glob.split('*')[0].replace(/[^/]*$/, '')
  const rest = glob.slice(fixed.length).replace(/[.+^$()|[\]\\]/g, '\\$&')
  return new RegExp(`^${at(from, fixed)}/${rest.replace(/\*\*\/|\*/g, (m) => (m === '*' ? '[^/]*' : '(.*/)?'))}$`)
}

function loads(file: string): string[] {
  const src = readFileSync(join(ROOT, file), 'utf8').replace(/^\s*(\/\*[\s\S]*?\*\/|\/\/.*$)/gm, '')
  const named = [...src.matchAll(/(?:from|import)\s*\(?\s*(?:\/\*.*?\*\/\s*)?['"]([^'"\n]+)['"]|new URL\(\s*'([^']+)',\s*import\.meta\.url/g)]
    .map((m) => find(file, m[1] ?? m[2])).filter((f) => f !== undefined)
  const globbed = [...src.matchAll(/import\.meta\.glob[^(]*\(\s*(\[[\s\S]*?\]|'[^']+')/g)]
    .flatMap((m) => [...m[1].matchAll(/'([^'!][^']*)'/g)].map((g) => matcher(file, g[1])))
    .flatMap((re) => files.filter((f) => re.test(f) && !isTest(f)))
  return [...named, ...globbed]
}

describe('source files', () => {
  it('are all loaded by the app', () => {
    const reached = new Set(ENTRIES), queue = [...ENTRIES]
    for (let f = queue.pop(); f; f = queue.pop()) for (const next of loads(f)) if (!reached.has(next)) { reached.add(next); queue.push(next) }
    const unreached = files.filter((f) => !reached.has(f) && !isTest(f)).sort()
    expect(unreached).toEqual(Object.keys(NOT_THE_APP).sort())
  })
})
