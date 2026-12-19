// BUBBLE GARDEN. a = crowd, c = sounds, d = any texture
let S = getState('S')
if (!S && !inputs.d) return { result: null }
if (!S) { S = { ov: surface(inputs.d), figs: new OffscreenCanvas(W, H), music: new Music(5), sparks: new Sparks(), ears: {}, b: [], free: [], blow: {}, mood: 0, to: 0, popped: 0, giant: time + 25, shake: 0 }; setState('S', S) }
const now = time, dt = Math.min(0.05, deltaTime), g = S.ov.g, crowd = Array.isArray(inputs.a) ? inputs.a : []
S.music.root = [60, 57, 62, 65][Math.floor(now / 60) % 4]
const bubble = (o) => S.b.push({ x: rnd(80, W - 80), y: H + 90, r: rnd(28, 74), vx: 0, vy: 0, hue: rnd(0, 360), born: now, w: rnd(0, 9), hp: 1, in: Math.random() < 0.3 ? pick(['fish', 'fish', 'butterfly', 'flower', 'star']) : null, ...o })
const heard = listen(inputs.c, S.ears, now, 4)
if (heard.clap) S.b.forEach((b, i) => { if (b.r < 60) b.popAt = now + i * 0.05 }) // a clap runs through the small ones
if (heard.whistle) for (let i = 0; i < 16; i++) bubble({ r: rnd(16, 34), x: W / 2 + rnd(-300, 300), y: H + rnd(20, 200) })
if (heard.cheer || heard.laugh) for (const b of S.b) { b.vy -= rnd(150, 420); b.vx += rnd(-300, 300) }
if (heard.sing) S.to += 1
if (!S.filled) { S.filled = true; for (let i = 0; i < 18; i++) bubble({ y: rnd(60, H) }) }
if (S.b.length < 26 && Math.random() < dt * 3) bubble({})
if (now > S.giant) { S.giant = now + 45; bubble({ r: 150, x: W / 2 + rnd(-200, 200), y: H + 160, hp: 6, in: 'treasure', hue: 45 }) }

g.clearRect(0, 0, W, H)
// people, drawn solid first and laid down see-through so limbs don't show overlaps
const f = S.figs.getContext('2d'); f.clearRect(0, 0, W, H)
for (const m of crowd) { const c = GLOW[m.id % 6]; g.globalAlpha = 0.12; g.strokeStyle = g.fillStyle = c; figure(g, m, 1.45); f.strokeStyle = f.fillStyle = c; figure(f, m, 1) }
g.globalAlpha = 0.62; g.drawImage(S.figs, 0, 0); g.globalAlpha = 1
for (const m of crowd) { const h = m.j.head, e = m.size * 0.14; g.fillStyle = '#10223a'; g.beginPath(); g.arc(h.x - e, h.y - e * 0.2, e * 0.38, 0, TAU); g.arc(h.x + e, h.y - e * 0.2, e * 0.38, 0, TAU); g.fill(); g.strokeStyle = '#10223a'; g.lineWidth = e * 0.3; g.beginPath(); g.arc(h.x, h.y + e * 0.35, e * 0.75, 0.2, Math.PI - 0.2); g.stroke() }

// hands together, then apart: blow a bubble as wide as your arms
for (const m of crowd) {
  const a = m.j.lw, b = m.j.rw; if (!a.ok || !b.ok) continue
  const d = Math.hypot(a.x - b.x, a.y - b.y), k = S.blow[m.id]
  if (d < m.size * 0.45) S.blow[m.id] = { t: now, r: 0 }
  else if (k) { k.r = Math.min(150, d * 0.42); k.x = (a.x + b.x) / 2; k.y = (a.y + b.y) / 2; if (d > m.size * 1.7 || now - k.t > 3.5) { if (k.r > 26) { bubble({ r: k.r, x: k.x, y: k.y, vy: -60, hue: rnd(0, 360), safe: now + 1.2, in: pick(['fish', 'butterfly', 'flower', 'star']) }); S.music.run(m.id % 4, [0, 2, 4], 12) } delete S.blow[m.id] } else film(k.x, k.y, k.r, 200, 1 + Math.sin(now * 20) * 0.03, now) }
}

const hits = crowd.flatMap((m) => ['lw', 'rw', 'head', 'la', 'ra'].filter((k) => m.j[k].ok).map((k) => ({ m, k, ...m.j[k], r: m.size * (k === 'head' ? 0.34 : 0.22) })))
S.b = S.b.filter((b) => {
  const lift = 34 + 1700 / b.r
  b.vx += (Math.sin(now * 0.6 + b.w) * 26 - b.vx) * dt * 0.9; b.vy += (-lift - b.vy) * dt * 0.9; b.x += b.vx * dt; b.y += b.vy * dt
  if (b.x < b.r) b.vx = Math.abs(b.vx) + 20; if (b.x > W - b.r) b.vx = -Math.abs(b.vx) - 20
  if (b.y < -b.r - 30) return false
  let pop = b.popAt && now > b.popAt, by = 3
  for (const h of hits) {
    const dx = b.x - h.x, dy = b.y - h.y, d = Math.hypot(dx, dy) || 1
    if (d > b.r + h.r || now < (b.safe || 0)) continue
    const speed = Math.hypot(h.vx, h.vy)
    // Gentle touches bounce it, quick ones pop it: little kids get both.
    b.vx += (dx / d) * 260 * dt * 8 + h.vx * 0.05; b.vy += (dy / d) * 260 * dt * 8 + h.vy * 0.05
    if (h.k !== 'head' && speed > 260 && now > (b.next || 0)) { by = h.m.id % 4; b.next = now + 0.25; if (--b.hp <= 0) pop = true; else { S.music.play(by, 6 - b.hp); S.sparks.burst(h.x, h.y, 14, ['#fff', '#ffe27a'], 240, 4) } }
  }
  if (pop) {
    const big = b.in === 'treasure'
    S.sparks.burst(b.x, b.y, big ? 160 : 12 + b.r / 3, big ? ['#ffe27a', '#fff', '#ffb627', '#ff7eb6'] : [`hsl(${b.hue},90%,80%)`, '#fff', '#bff4ff'], big ? 700 : 160 + b.r * 2, big ? 9 : 4, 120)
    S.music.play(by, Math.round(10 - b.r / 11)) // small bubbles ring high, big ones low
    if (b.in && !big) S.free.push({ kind: b.in, x: b.x, y: b.y, t: 0, hue: b.hue, d: Math.random() < 0.5 ? -1 : 1 })
    if (big) { S.to += 1; S.music.run(4, [0, 2, 4, 5, 7, 9], 12); for (let i = 0; i < 8; i++) S.free.push({ kind: pick(['fish', 'butterfly', 'star']), x: b.x + rnd(-60, 60), y: b.y + rnd(-60, 60), t: 0, hue: rnd(0, 360), d: i % 2 ? 1 : -1 }) }
    S.popped++; return false
  }
  if (b.in) critter(b.in, b.x, b.y, b.r * 0.42, b.hue, Math.sin(now * 2 + b.w) * 0.3, 1)
  film(b.x, b.y, b.r, b.hue, 1 + Math.sin(now * 3 + b.w) * 0.025, now)
  return true
})
S.free = S.free.filter((c) => { c.t += dt; c.x += c.d * (70 + c.t * 40) * dt; c.y -= (40 + Math.sin(c.t * 5) * 70) * dt; critter(c.kind, c.x, c.y, 26, c.hue, c.d > 0 ? 0 : Math.PI, Math.min(1, 6 - c.t)); return c.t < 6 && S.free.length < 60 })
S.sparks.draw(g, dt)
if (!crowd.length) words(g, 'REACH OUT AND TOUCH A BUBBLE', W / 2, 90 + Math.sin(now * 2) * 5, 42, '#e9fbff', 0.9)
S.mood = ease(S.mood, S.to + now / 90, 0.8, dt)

function film(x, y, r, hue, q, t) {
  g.save(); g.translate(x, y); g.scale(q, 1 / q)
  const a = g.createRadialGradient(-r * 0.25, -r * 0.3, r * 0.2, 0, 0, r); a.addColorStop(0, 'rgba(255,255,255,.04)'); a.addColorStop(0.72, `hsla(${hue},90%,75%,.10)`); a.addColorStop(0.92, `hsla(${hue + 60 + Math.sin(t + x * 0.01) * 40},95%,75%,.42)`); a.addColorStop(1, 'rgba(255,255,255,.85)')
  g.fillStyle = a; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill()
  g.fillStyle = 'rgba(255,255,255,.85)'; g.beginPath(); g.ellipse(-r * 0.42, -r * 0.48, r * 0.2, r * 0.1, -0.75, 0, TAU); g.fill(); g.beginPath(); g.arc(r * 0.45, r * 0.5, r * 0.06, 0, TAU); g.fill(); g.restore()
}
function critter(kind, x, y, r, hue, a, alpha) {
  g.save(); g.globalAlpha = Math.max(0, alpha); g.translate(x, y); const c = `hsl(${hue},90%,66%)`, flap = Math.sin(now * 9 + x * 0.02)
  if (kind === 'fish') { if (a > 1.6) g.scale(-1, 1); else g.rotate(a); g.fillStyle = c; g.beginPath(); g.ellipse(0, 0, r, r * 0.6, 0, 0, TAU); g.fill(); g.beginPath(); g.moveTo(-r * 0.8, 0); g.lineTo(-r * 1.6, -r * 0.55 + flap * r * 0.2); g.lineTo(-r * 1.6, r * 0.55 + flap * r * 0.2); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.arc(r * 0.45, -r * 0.12, r * 0.2, 0, TAU); g.fill(); g.fillStyle = '#122'; g.beginPath(); g.arc(r * 0.5, -r * 0.12, r * 0.1, 0, TAU); g.fill() }
  else if (kind === 'butterfly') { g.fillStyle = c; for (const s of [-1, 1]) { g.save(); g.scale(s * (0.55 + 0.45 * Math.abs(flap)), 1); g.beginPath(); g.ellipse(r * 0.6, -r * 0.35, r * 0.6, r * 0.5, 0.5, 0, TAU); g.ellipse(r * 0.5, r * 0.45, r * 0.42, r * 0.36, -0.5, 0, TAU); g.fill(); g.restore() } g.fillStyle = '#2a2438'; g.beginPath(); g.ellipse(0, 0, r * 0.1, r * 0.7, 0, 0, TAU); g.fill() }
  else if (kind === 'flower') { g.rotate(now); g.fillStyle = c; for (let i = 0; i < 6; i++) { g.rotate(TAU / 6); g.beginPath(); g.ellipse(0, -r * 0.65, r * 0.32, r * 0.5, 0, 0, TAU); g.fill() } g.fillStyle = '#ffe27a'; g.beginPath(); g.arc(0, 0, r * 0.34, 0, TAU); g.fill() }
  else { g.rotate(now * 0.6); g.fillStyle = '#ffe27a'; starShape(g, r * (kind === 'treasure' ? 1.5 : 1)); g.fill() }
  g.restore()
}
S.ov.tex.needsUpdate = true
return { result: { overlay: S.ov.tex, mood: S.mood, ...S.music.step(now), popped: S.popped, bubbles: S.b.length, heard: Object.keys(heard).join() } }
