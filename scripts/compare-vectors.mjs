/**
 * Compares two recordings of the node tests frame by frame: the Rust nodes run behind the page's
 * host (tests/helpers/coreNode.ts says how) against the committed ones, which the TypeScript
 * executors made.
 *
 *   node scripts/compare-vectors.mjs <dir> [<base>] [--nodes a,b] [--show 3]
 *
 * For each frame: what the node put out or threw, the calls it made on the page's services, and
 * its Math.random draws and clock readings. A node's numbers may differ by its declared parity
 * (native/parity.json), as in the native replay. Exits 1 when any frame differs.
 */
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const flag = (name) => {
  const i = args.indexOf(name)
  return i < 0 ? undefined : args.splice(i, 2)[1]
}
const only = flag('--nodes')?.split(',')
const show = Number(flag('--show') ?? 2)
const [dir, base = 'native/vectors'] = args
if (!dir) {
  console.error('usage: node scripts/compare-vectors.mjs <dir> [<base>] [--nodes a,b] [--show n]')
  process.exit(2)
}

const parity = JSON.parse(fs.readFileSync('native/parity.json', 'utf8'))
const bits = new DataView(new ArrayBuffer(8))
const asInt = (x) => {
  bits.setFloat64(0, x)
  const n = bits.getBigInt64(0)
  return n < 0n ? -(n & 0x7fffffffffffffffn) : n
}
/** Whether two numbers are the same, as `node`'s parity has it. */
function near(a, b, { ulps = 0, relative = 0 } = {}) {
  if (Object.is(a, b)) return true
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false
  return Math.abs(Number(asInt(a) - asInt(b))) <= ulps || Math.abs(a - b) <= relative * Math.max(1, Math.abs(a))
}

/** Where `a` and `b` first differ, as a path and the two values; null when they don't. */
function differ(a, b, at, allow) {
  if (typeof a === 'number' && typeof b === 'number') return near(a, b, allow) ? null : [at, a, b]
  // The core's own object (a board, a physics world) is its name to a page.
  if (typeof b === 'string' && a?.$handle !== undefined) return b === `handle:${a.$handle}` ? null : [at, a, b]
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return a === b ? null : [at, a, b]
  if (Array.isArray(a) !== Array.isArray(b)) return [at, a, b]
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const k of keys) {
    if (!(k in a) || !(k in b)) return [`${at}.${k}`, a[k], b[k]]
    const d = differ(a[k], b[k], `${at}.${k}`, allow)
    if (d) return d
  }
  return null
}

const short = (v) => {
  const s = JSON.stringify(v) ?? 'nothing'
  return s.length > 160 ? `${s.slice(0, 160)}…` : s
}

/**
 * A frame's calls. A canvas read the browser refuses is one the node knows is refused (it throws
 * the browser's message), so the core never makes it.
 */
const refused = (c) => Array.isArray(c) && c[0] === 'gfxCanvasRead' && typeof c[3] === 'string' && c[3].startsWith('Failed to execute')
/**
 * A Tone player as the core makes it: without its file and its Autoplay, which its node fetches,
 * decodes and starts itself.
 */
function player(c) {
  if (!Array.isArray(c) || c[0] !== 'audioNew' || c[2] !== 'Player') return c
  const options = { ...c[3] }
  delete options.url
  delete options.autostart
  return ['audioNew', c[1], 'Player', options]
}
/**
 * A canvas a module keeps is made once a page, so the recording has it sized in its first story
 * only; the core makes one each run. The sizing is left out where only the core has it.
 */
const sized = (c) => Array.isArray(c) && c[0] === 'gfxCanvasRead' && c[2]?.[0]?.[0] === 'width' && c[2][1]?.[0] === 'height'
const keptCanvas = (then, now) => now.map((c, i) => (sized(c) && then[i]?.[0] === 'gfxCanvasRead' && !sized(then[i]) ? [c[0], c[1], c[2].slice(2), c[3]] : c))
const callsOf = (frame) => (frame.net?.calls ?? []).filter((c) => !refused(c)).map(player)

let bad = 0
const good = []
for (const node of fs.readdirSync(dir).sort()) {
  if (only && !only.includes(node)) continue
  let frames = 0
  const wrong = []
  for (const file of fs.readdirSync(path.join(dir, node))) {
    const was = path.join(base, node, file)
    if (!fs.existsSync(was)) {
      wrong.push(`${file}: not in ${base}`)
      continue
    }
    const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'))
    const [now, then] = [read(path.join(dir, node, file)), read(was)]
    if (now.cases.length !== then.cases.length) wrong.push(`${file}: ${now.cases.length} cases, recorded ${then.cases.length}`)
    then.cases.forEach((c, i) => {
      const mine = now.cases[i]
      if (!mine || c.opaque || c.dirty) return
      for (const [f, frame] of c.frames.entries()) {
        frames++
        const got = mine.frames[f]
        if (!got) return void wrong.push(`${c.test} #${i}: ${mine.frames.length} frames, recorded ${c.frames.length}`)
        for (const k of ['error', 'out', 'random', 'dateNow', 'perfNow']) {
          const d = differ(frame[k], got[k], k, parity[node])
          if (d) wrong.push(`${c.test} #${i} frame ${f}: ${d[0]}: recorded ${short(d[1])}, the core ${short(d[2])}`)
        }
        const calls = callsOf(frame)
        const d = differ(calls, keptCanvas(calls, callsOf(got)), 'calls', parity[node])
        if (d) wrong.push(`${c.test} #${i} frame ${f}: ${d[0]}: recorded ${short(d[1])}, the core ${short(d[2])}`)
      }
    })
  }
  if (!wrong.length) {
    good.push(`${node} (${frames})`)
    continue
  }
  bad++
  console.log(`✗ ${node}: ${wrong.length} differences in ${frames} frames`)
  for (const w of wrong.slice(0, show)) console.log(`    ${w}`)
}
console.log(`✓ ${good.length} nodes the same: ${good.join(', ')}`)
if (bad) console.log(`✗ ${bad} nodes differ`)
process.exit(bad ? 1 : 0)
