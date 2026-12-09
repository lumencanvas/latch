import fs from 'node:fs'
const rows = JSON.parse(fs.readFileSync('summary.json', 'utf8'))
const stat = new Map(JSON.parse(fs.readFileSync('nodes.json', 'utf8')).map((s) => [s.id, s]))
const SVC = { audio: /services\/audio|bellows|tone/i, gfx: /services\/visual|three|ThreeShader|webgl/i, ai: /services\/ai/i, conn: /services\/connections|services\/ble|services\/clasp|conduyt|services\/midi|services\/serial/i, dom2d: /services\/canvas|canvas2d/i }
const out = { pure: [], 'pure + clock/random': [], net_device: [], gfx: [], audio: [], ai: [], code: [], browser_other: [] }
for (const r of rows) {
  const s = stat.get(r.id) ?? { closure: [], pkgs: [], globals: [] }
  const reach = new Set()
  for (const f of s.closure) for (const [k, re] of Object.entries(SVC)) if (re.test(f)) reach.add(k)
  for (const p of s.pkgs) { if (p === 'three') reach.add('gfx'); if (/tone|bellows/i.test(p)) reach.add('audio'); if (/transformers|onnx|mediapipe|kokoro/.test(p)) reach.add('ai'); if (/clasp|mqtt/.test(p)) reach.add('conn') }
  for (const g of s.globals) { if (['ble', 'serial', 'usb_hid', 'midi', 'camera_mic', 'fetch', 'websocket'].includes(g)) reach.add('conn'); if (g === 'webaudio') reach.add('audio') }
  r.reach = [...reach]
  const runs = r.cls.startsWith('pure') || r.cls.startsWith('runs')
  let b
  if (r.cat === 'code' && /function|code|expression/.test(r.id)) b = 'code'
  else if (reach.has('ai')) b = 'ai'
  else if (reach.has('audio')) b = 'audio'
  else if (reach.has('gfx') || reach.has('dom2d')) b = 'gfx'
  else if (reach.has('conn')) b = 'net_device'
  else if (runs && (r.cls === 'pure')) b = 'pure'
  else if (runs) b = 'pure + clock/random'
  else b = 'browser_other'
  r.bucket = b
  out[b].push(r)
}
for (const [k, v] of Object.entries(out)) console.log(k.padEnd(20), String(v.length).padStart(3), ' stateful', v.filter((r) => r.state).length, ' async', v.filter((r) => r.async).length, ' tested', v.filter((r) => r.tested).length, ' node.ts lines', v.reduce((n, r) => n + (r.lines ?? 0), 0))
console.log('\npure by category', Object.entries([...out.pure, ...out['pure + clock/random']].reduce((m, r) => (m[r.cat] = (m[r.cat] ?? 0) + 1, m), {})).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${n}`).join(', '))
console.log('\nbrowser_other:', out.browser_other.map((r) => r.id).join(' '))
console.log('\npure + clock/random:', out['pure + clock/random'].map((r) => r.id).join(' '))
const pv = [...out.pure, ...out['pure + clock/random']]
console.log('\npure frames recorded', pv.reduce((n, r) => n + r.frames, 0), 'output values', pv.reduce((n, r) => n + r.outputs, 0))
fs.writeFileSync('buckets.json', JSON.stringify(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.map((r) => r.id)])), null, 1))
