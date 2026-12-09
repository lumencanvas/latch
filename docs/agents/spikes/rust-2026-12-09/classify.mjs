// Classify every LATCH node by what its executor code reaches (value imports only, no .vue views).
// Usage: node classify.mjs <repo> > out.json
import fs from 'node:fs'
import path from 'node:path'

const repo = path.resolve(process.argv[2])
const SRC = path.join(repo, 'src/renderer')
const exts = ['.ts', '/index.ts', '.js', '.mjs']

function resolve(from, spec) {
  let base
  if (spec.startsWith('@/')) base = path.join(SRC, spec.slice(2))
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec)
  else return { pkg: spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0] }
  if (base.endsWith('.vue') || base.endsWith('.css') || base.endsWith('.json') || base.endsWith('?raw') || base.includes('?')) return { skip: true }
  if (fs.existsSync(base) && fs.statSync(base).isFile()) return { file: base }
  for (const e of exts) if (fs.existsSync(base + e)) return { file: base + e }
  return { missing: base }
}

const importRe = /(?:^|\n)[ \t]*(import|export)[ \t]+(type[ \t]+)?([^;'"`]*?)[ \t\n]*from[ \t]*['"]([^'"\s]+)['"]|(?:^|\n)[ \t]*import[ \t]*['"]([^'"\s]+)['"]|\bimport\(\s*['"]([^'"\s]+)['"]\s*\)/g
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1')
const cache = new Map()
function edges(file) {
  if (cache.has(file)) return cache.get(file)
  const src = stripComments(fs.readFileSync(file, 'utf8'))
  const out = []
  for (const m of src.matchAll(importRe)) {
    if (m[2]) continue // import type / export type
    const spec = m[4] ?? m[5] ?? m[6]
    if (m[3] && /^\{\s*(type\s+\w+\s*(as\s+\w+)?\s*,?\s*)+\}$/.test(m[3].trim())) continue // { type A, type B }
    out.push({ spec, dynamic: !!m[6] })
  }
  cache.set(file, { src, out })
  return cache.get(file)
}

const GLOBALS = {
  ble: /navigator\.bluetooth|BluetoothDevice/,
  serial: /navigator\.serial/,
  usb_hid: /navigator\.(usb|hid)/,
  midi: /requestMIDIAccess/,
  camera_mic: /mediaDevices|getUserMedia|getDisplayMedia/,
  gpu: /navigator\.gpu|WebGL|getContext\(\s*['"]webgl/,
  canvas2d: /OffscreenCanvas|getContext\(\s*['"]2d|createElement\(\s*['"]canvas|ImageData\b/,
  dom: /\bdocument\.|\bwindow\.(?!setTimeout|clearTimeout|setInterval|clearInterval)/,
  fetch: /\bfetch\(/,
  websocket: /new WebSocket/,
  webaudio: /AudioContext|AudioWorklet|AudioBuffer\b/,
  worker: /new Worker/,
  storage: /indexedDB|localStorage|Dexie|navigator\.storage/,
  random: /Math\.random/,
  clock: /Date\.now\(|performance\.now\(/,
  raf: /requestAnimationFrame/,
}

function closure(entry) {
  const files = new Set(), pkgs = new Set(), missing = new Set()
  const stack = [entry]
  while (stack.length) {
    const f = stack.pop()
    if (files.has(f)) continue
    files.add(f)
    for (const { spec } of edges(f).out) {
      const r = resolve(f, spec)
      if (r.pkg) pkgs.add(r.pkg)
      else if (r.file) stack.push(r.file)
      else if (r.missing) missing.add(path.relative(repo, r.missing))
    }
  }
  return { files, pkgs, missing }
}

function nodeFiles(dir) {
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...nodeFiles(p))
    else if (e.name === 'node.ts') out.push(p)
  }
  return out
}

const testsText = (() => {
  const all = []
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.test\.ts$/.test(e.name)) all.push(fs.readFileSync(p, 'utf8')) } }
  walk(path.join(repo, 'tests'))
  return all.join('\n')
})()

const rows = []
for (const nf of nodeFiles(path.join(SRC, 'registry')).sort()) {
  const { files, pkgs, missing } = closure(nf)
  const src = fs.readFileSync(nf, 'utf8')
  const id = (src.match(/\bid:\s*['"]([^'"]+)['"]/) ?? [])[1] ?? path.basename(path.dirname(nf))
  const category = path.relative(path.join(SRC, 'registry'), nf).split(path.sep)[0]
  const globals = new Set()
  for (const f of files) {
    const s = edges(f).src
    for (const [k, re] of Object.entries(GLOBALS)) if (re.test(s)) globals.add(k)
  }
  // executor imported from engine/executors?
  const execImport = [...src.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]@\/engine\/executors\/[^'"]+['"]/g)].flatMap((m) => m[1].split(',').map((x) => x.trim().split(/\s+as\s+/)[0])).filter((x) => /Executor$/.test(x))
  const tested = fs.existsSync(path.join(path.dirname(nf), 'node.test.ts')) || execImport.some((x) => new RegExp(`\\b${x}\\b`).test(testsText))
  rows.push({
    id, category, file: path.relative(repo, nf), lines: src.split('\n').length,
    closureFiles: files.size, closure: [...files].map((f) => path.relative(SRC, f)), pkgs: [...pkgs].filter((p) => p !== 'vue').sort(), globals: [...globals].sort(),
    async: /async\s*\(\s*ctx|async function|executor:\s*async|=\s*async\s*\(/.test(src), state: /defineNodeState/.test(src), tested, missing: [...missing],
  })
}
console.log(JSON.stringify(rows, null, 1))
