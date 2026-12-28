/**
 * What a file of the page brings with it when it loads: the static imports it reaches, as the
 * bundler follows them (types and `import()` left out), and the shortest way to each package.
 */
import { existsSync, globSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const ROOT = resolve(__dirname, '../..')
const APP = join(ROOT, 'src/renderer')

const STATEMENT = /^\s*(?:import|export)\s+(?!type\b)(?:([^;'"]*?)\sfrom\s*)?['"]([^'"]+)['"]/gm
const EAGER = /import\.meta\.glob(?:<[^>]*>)?\(\s*(\[[^\]]*\]|'[^']*')\s*,\s*\{[^}]*eager:\s*true/g

/** `{ type A, type B }` alone names nothing to load. */
function namesOnlyTypes(clause: string | undefined): boolean {
  const braces = clause?.match(/^\{([^}]*)\}$/)
  return !!braces && braces[1].split(',').every((n) => !n.trim() || n.trim().startsWith('type '))
}

function fileOf(from: string, spec: string): string | null {
  const [path] = spec.split('?')
  const base = path.startsWith('@/') ? join(APP, path.slice(2))
    : path.startsWith('@latch/engine-ts') ? join(ROOT, 'packages/engine-ts/src', path.slice('@latch/engine-ts'.length))
      : path.startsWith('.') ? resolve(dirname(from), path) : null
  if (!base) return null
  const found = [base, `${base}.ts`, `${base}.vue`, `${base}.js`, join(base, 'index.ts')].find((f) => existsSync(f) && statSync(f).isFile())
  if (!found) throw new Error(`${relative(ROOT, from)} imports ${spec}, which isn't there`)
  return found
}

/** Every package `entry` brings, each with the files that lead to it. */
export function packagesOf(entry: string): Map<string, string[]> {
  const start = join(APP, entry)
  const cameFrom = new Map<string, string | null>([[start, null]])
  const packages = new Map<string, string[]>()
  const queue = [start]
  const add = (file: string, by: string) => {
    if (cameFrom.has(file) || !/\.(ts|vue|js)$/.test(file)) return
    cameFrom.set(file, by)
    queue.push(file)
  }
  for (let file = queue.shift(); file; file = queue.shift()) {
    let text = readFileSync(file, 'utf8')
    if (file.endsWith('.vue')) text = [...text.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n')
    for (const [, clause, spec] of text.matchAll(STATEMENT)) {
      if (namesOnlyTypes(clause?.trim())) continue
      const next = fileOf(file, spec)
      if (next) { add(next, file); continue }
      const name = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/')
      if (packages.has(name)) continue
      const way: string[] = []
      for (let f: string | null | undefined = file; f; f = cameFrom.get(f)) way.unshift(relative(APP, f))
      packages.set(name, way)
    }
    for (const [, patterns] of text.matchAll(EAGER)) {
      for (const [, pattern] of patterns.matchAll(/'([^'!][^']*)'/g)) {
        for (const found of globSync(pattern.replace(/^@\//, `${APP}/`), { cwd: dirname(file) })) {
          const path = resolve(dirname(file), found)
          if (!path.endsWith('.test.ts')) add(path, file)
        }
      }
    }
  }
  return packages
}
