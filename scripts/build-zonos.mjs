#!/usr/bin/env node
/**
 * Builds ZONOS3 Mini's in-browser engine (Zyphra/ZONOS3-Mini's `servers/web`, MIT) into
 * `public/vendor/zonos3/<commit>/`, for `src/renderer/services/ai/zonos.ts`. The result is committed: this runs
 * only to move to another version.
 *
 *   node scripts/build-zonos.mjs
 *
 * It fetches the source at COMMIT with git and builds its two workers with this repository's Vite. (The engine's own
 * page client isn't built: it would fetch 21 MB of the preset voices' recordings, which LATCH has no use for.)
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'vite'

const REPO = 'https://github.com/Zyphra/ZONOS3-Mini.git'
const COMMIT = '9d9dfaae33f8b8303f22966e7b047fb976f261b2'

/** What LATCH changes in it: `from` must be there exactly once. */
const CHANGES = [
  {
    // It kept every recording it was given for as long as the page is open. A voice is all LATCH asks for.
    file: 'src/api/speakers.ts',
    from: 'sendJson(sink, { id, embedding: Array.from(emb, x => Math.round(x * 1e6) / 1e6) });',
    to: 'this.sessions.get(sessionId(req) ?? \'\')?.delete(id);\n    $&',
  },
]

const root = resolve(import.meta.dirname, '..')
const out = join(root, 'public/vendor/zonos3', COMMIT.slice(0, 8))
const work = realpathSync(mkdtempSync(join(tmpdir(), 'latch-zonos-'))) // (Vite names a file by its real path)
const git = (...args) => execFileSync('git', args, { cwd: work, stdio: ['ignore', 'ignore', 'inherit'] })

try {
  git('clone', '--quiet', '--filter=blob:none', '--no-checkout', REPO, '.')
  git('sparse-checkout', 'set', 'servers/web', 'servers/api', 'model/src/zonos3/registries', 'studio/src/lib')
  git('checkout', '--quiet', COMMIT)
  const web = join(work, 'servers/web')

  const made = new Set()
  const latchChanges = {
    name: 'latch-changes',
    enforce: 'pre',
    transform(code, id) {
      for (const c of CHANGES) {
        if (id.split('?')[0] !== join(web, c.file)) continue
        if (code.split(c.from).length !== 2) throw new Error(`${c.file} isn't the source this changes`)
        code = code.replace(c.from, c.to)
        made.add(c)
      }
      return code
    },
  }
  for (const [name, entry] of [['worker', 'src/worker.ts'], ['codec-worker', 'src/codec-worker.ts']]) {
    await build({
      root: web, configFile: false, publicDir: false, logLevel: 'warn', plugins: [latchChanges],
      build: {
        outDir: join(work, 'out'), emptyOutDir: false, target: 'es2022', modulePreload: false, chunkSizeWarningLimit: 2000,
        rollupOptions: { input: { [name]: join(web, entry) }, output: { entryFileNames: '[name].js', codeSplitting: false } },
      },
    })
  }
  if (made.size !== CHANGES.length) throw new Error('not every change was made')

  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  for (const f of ['worker.js', 'codec-worker.js']) copyFileSync(join(work, 'out', f), join(out, f))
  copyFileSync(join(work, 'LICENSE'), join(out, 'LICENSE'))
  for (const f of ['worker.js', 'codec-worker.js']) console.log(`${join(out, f)}  ${Math.round(statSync(join(out, f)).size / 1000)} kB`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
