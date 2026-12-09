import fs from 'node:fs'
const grid = JSON.parse(fs.readFileSync('grid.json', 'utf8'))
const stat = JSON.parse(fs.readFileSync('nodes.json', 'utf8'))
const byFile = new Map(stat.map((s) => ['/' + s.file, s]))
const HEAVY = { gfx: ['three'], audio: ['tone', 'bellows', '@bellows'], ai: ['@huggingface/transformers', 'onnxruntime-web', '@mediapipe/tasks-vision', '@mediapipe/tasks-audio', '@mediapipe/tasks-text', 'kokoro-js'], net: ['@clasp-to/core', 'mqtt'] }
const rows = grid.map((g) => {
  const s = byFile.get(g.file) ?? {}
  const pk = s.pkgs ?? [], gl = s.globals ?? []
  const heavy = Object.entries(HEAVY).filter(([, ps]) => pk.some((p) => ps.some((q) => p === q || p.startsWith(q)))).map(([k]) => k)
  const dev = gl.filter((x) => ['ble', 'serial', 'usb_hid', 'midi', 'camera_mic'].includes(x))
  const ranClean = !g.importError && g.errorCount === 0 && g.frames > 0
  const ranSome = !g.importError && g.frames > 0
  let cls
  if (g.importError) cls = 'import fails headless'
  else if (ranClean && g.deterministic && g.random === 0) cls = g.clock > 0 ? 'pure, reads the clock' : 'pure'
  else if (ranClean && !g.deterministic) cls = g.random > 0 ? 'runs, random' : 'runs, not deterministic'
  else if (ranClean) cls = 'runs, random (deterministic here)'
  else if (ranSome) cls = 'runs for some inputs'
  else cls = 'needs browser'
  return { id: g.id ?? g.file, cat: s.category, cls, heavy, dev, err: (g.errors ?? [])[0] ?? g.importError ?? '', outputs: g.outputs ?? 0, frames: g.frames ?? 0, state: s.state, async: s.async, tested: s.tested, lines: s.lines, clock: g.clock, random: g.random, ms: g.ms }
})
const count = (f) => rows.filter(f).length
const by = (k) => rows.reduce((m, r) => (m[r[k]] = (m[r[k]] ?? 0) + 1, m), {})
console.log('classes', by('cls'))
const pure = rows.filter((r) => r.cls.startsWith('pure'))
console.log('pure total', pure.length, 'stateful', pure.filter((r) => r.state).length, 'async', pure.filter((r) => r.async).length, 'tested', pure.filter((r) => r.tested).length, 'lines', pure.reduce((n, r) => n + r.lines, 0), 'vectors(frames)', pure.reduce((n, r) => n + r.frames, 0), 'outputs', pure.reduce((n, r) => n + r.outputs, 0))
const cats = {}
for (const r of rows) { const c = (cats[r.cat] ??= {}); c[r.cls] = (c[r.cls] ?? 0) + 1 }
for (const [c, v] of Object.entries(cats).sort()) console.log(c.padEnd(13), JSON.stringify(v))
const errs = {}
for (const r of rows.filter((r) => r.cls === 'needs browser' || r.cls === 'runs for some inputs')) { const k = r.err.replace(/['"][^'"]*['"]/g, "'…'").slice(0, 60); errs[k] = (errs[k] ?? 0) + 1 }
console.log('top errors', Object.entries(errs).sort((a, b) => b[1] - a[1]).slice(0, 14))
console.log('not deterministic:', rows.filter((r) => r.cls.includes('not deterministic') || r.cls.includes('random')).map((r) => `${r.id}(r${r.random},c${r.clock})`).join(' '))
console.log('runs for some inputs:', rows.filter((r) => r.cls === 'runs for some inputs').map((r) => `${r.id}: ${r.err.slice(0, 50)}`).join('\n  '))
console.log('import fails:', rows.filter((r) => r.cls === 'import fails headless').map((r) => `${r.id}: ${r.err.slice(0, 80)}`).join('\n  '))
fs.writeFileSync('summary.json', JSON.stringify(rows, null, 1))
