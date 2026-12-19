// MERRY MAIN STREET: snowflakes to catch, bells in your hands, a tree to light up together.
// a = cast, b = hands, c = sound scores, d = any texture (for its class)
const TINT = ['#ffd166', '#ff7eb6', '#7df0c0', '#8fb8ff']
// Each chapter lasts until the tree is full, or a few minutes, then the street changes.
const CHAPTERS = [
  { name: 'dusk', root: 60, kinds: ['snow', 'snow', 'snow', 'star'], goal: 30 },
  { name: 'night', root: 57, kinds: ['snow', 'snow', 'mint', 'star'], goal: 36 },
  { name: 'aurora', root: 62, kinds: ['snow', 'snow', 'star'], goal: 36 },
  { name: 'candy', root: 65, kinds: ['mint', 'mint', 'lime', 'star'], goal: 42 },
]
let S = getState('S')
if (!S && !inputs.d) return { result: null }
if (!S) {
  S = { ov: surface(inputs.d), sky: surface(inputs.d, 640, 360), music: new Music(5), sparks: new Sparks(), ears: {}, flakes: [], flying: [], trails: {}, dust: Array.from({ length: 150 }, () => ({ x: rnd(0, W), y: rnd(0, H), z: rnd(0.3, 1) })), lit: 0, shown: 0, chapter: 0, since: time, party: -99, wind: 0, train: -999, clap: -99, laugh: -99, sing: -99, five: 0, joy: [0, 0, 0, 0], energy: 0, heard: null,
    art: { snow: [0, 1, 2].map(snowflake), mint: [peppermint()], lime: [peppermint('#1fa36b')], star: [goldStar()] }, rockets: [], stars: Array.from({ length: 130 }, () => [rnd(0, 640), rnd(0, 230), rnd(0.5, 1.7), rnd(0, 9)]) }
  setState('S', S)
}
const now = time, dt = Math.min(0.05, deltaTime), g = S.ov.g
const men = inputs.a?.men || [], hands = inputs.b || []
let ch = CHAPTERS[S.chapter]
const party = now - S.party < 15
S.music.root = ch.root

// --- sounds in the room
const heard = listen(inputs.c, S.ears, now)
if (heard.clap) { S.clap = now; S.music.run(4, [0, 2, 4, 5, 7, 9], 24); for (const f of S.flakes) S.sparks.burst(f.x, f.y, 5, ['#fff', '#bfe4ff'], 120, 3) }
if (heard.whistle && now - S.train > 24) S.train = now
if (heard.cheer) S.wind = 1
if (heard.laugh) S.laugh = now
if (heard.sing) S.sing = now
for (const k in heard) S.heard = { k, at: now }
if (now - S.train > 110) S.train = now // it also comes by on its own
S.wind *= Math.exp(-dt * 0.45)
const candyRain = now - S.laugh < 9

// --- draw
g.clearRect(0, 0, W, H)
g.fillStyle = '#fff'
const fall = party ? 2.2 : 1
for (const d of S.dust) {
  d.y += (26 + 60 * d.z) * dt * fall; d.x += (Math.sin(now * 0.7 + d.z * 9) * 14 + S.wind * 900 * d.z) * dt
  if (d.y > H + 5) { d.y = -5; d.x = rnd(0, W) } if (d.x > W + 5) d.x = -5
  g.globalAlpha = 0.35 + d.z * 0.5; g.beginPath(); g.arc(d.x, d.y, 1 + d.z * 2.4, 0, TAU); g.fill()
}
g.globalAlpha = 1

// --- big flakes to catch
const want = (party ? 26 : 13) + (candyRain ? 8 : 0)
if (S.flakes.length < want && Math.random() < dt * 5) {
  let kind = candyRain ? pick(['mint', 'lime']) : pick(ch.kinds)
  if (kind === 'star' && S.flakes.filter((f) => f.kind === 'star').length > 1) kind = ch.kinds[0]
  S.flakes.push({ kind, art: pick(S.art[kind]), x: rnd(60, W - 60), y: -60, r: kind === 'star' ? 44 : rnd(34, 50), v: rnd(55, 105), a: rnd(0, TAU), spin: rnd(-1, 1), sway: rnd(0, 9) })
}
for (const f of S.flakes) {
  f.y += f.v * dt * (1 - S.wind * 2.2); f.x += (Math.sin(now * 0.9 + f.sway) * 26 + S.wind * 520) * dt; f.a += f.spin * dt
  if (f.x > W + 70) f.x = -60
  if (f.y < -130) f.y = -130
  g.save(); g.translate(f.x, f.y); g.rotate(f.a); g.drawImage(f.art, -f.r * 1.25, -f.r * 1.25, f.r * 2.5, f.r * 2.5); g.restore()
}

// --- hands: catch, chime, leave ribbons
const tree = project([0, 4 + (S.lit / ch.goal) * 7, -22])
const tips = []
men.forEach((m, i) => {
  S.joy[i] = Math.max(0, S.joy[i] - dt)
  const h = hands[i]
  if (!m.on || !h) { delete S.trails[i + 'left']; delete S.trails[i + 'right']; return }
  for (const side of ['left', 'right']) {
    if (!h[side]) continue
    const p = project(h[side]), key = i + side, t = (S.trails[key] ??= { pts: [], x: p.x, y: p.y, v: 0, bell: 0 })
    const v = Math.hypot(p.x - t.x, p.y - t.y) / Math.max(dt, 0.008)
    t.v = ease(t.v, v, 12, dt); t.x = p.x; t.y = p.y
    t.pts.push([p.x, p.y]); if (t.pts.length > 16) t.pts.shift()
    tips.push({ i, side, x: p.x, y: p.y, demo: m.demo })
    S.energy = Math.min(1, S.energy + Math.min(1, t.v / 1500) * dt * 0.5)
    // Moving a hand rings bells: up is high, down is low, faster is more of them.
    if (t.v > (m.demo ? 900 : 260) && now > t.bell) { t.bell = now + Math.max(0.14, 0.5 - t.v / 4000) + (m.demo ? 0.8 : 0); S.music.play(i, Math.round((1 - p.y / H) * 11) - 2) }
    g.save(); g.lineCap = 'round'; g.globalCompositeOperation = 'lighter'; g.strokeStyle = TINT[i]
    for (let k = 1; k < t.pts.length; k++) { g.globalAlpha = (k / t.pts.length) * Math.min(0.75, t.v / 700); g.lineWidth = 2 + (k / t.pts.length) * 13; g.beginPath(); g.moveTo(...t.pts[k - 1]); g.lineTo(...t.pts[k]); g.stroke() }
    g.restore()
    S.flakes = S.flakes.filter((f) => {
      if (Math.hypot(f.x - p.x, f.y - p.y) > f.r + 44) return true
      S.sparks.burst(f.x, f.y, f.kind === 'star' ? 46 : 20, f.kind === 'star' ? ['#ffe27a', '#fff', '#ffb627'] : ['#fff', '#bfe4ff', TINT[i]], f.kind === 'star' ? 420 : 270, f.kind === 'star' ? 8 : 5)
      const d = Math.round((1 - f.y / H) * 9)
      if (f.kind === 'star') { S.music.run(i, [d, d + 2, d + 4], 12) } else S.music.play(i, d)
      S.joy[i] = 1.6
      if (!party) S.flying.push({ x0: f.x, y0: f.y, t: 0, c: TINT[i], n: f.kind === 'star' ? 3 : 1 })
      return false
    })
  }
})

// --- two different cookies touching hands: high five
for (const a of tips) for (const b of tips) if (a.i < b.i && now > S.five && Math.hypot(a.x - b.x, a.y - b.y) < 62) {
  S.five = now + 1.4; S.joy[a.i] = S.joy[b.i] = 2.5
  S.sparks.burst((a.x + b.x) / 2, (a.y + b.y) / 2, 80, [TINT[a.i], TINT[b.i], '#fff'], 520, 8)
  S.music.run(a.i, [5, 7, 9], 12); S.music.run(b.i, [4, 6, 8], 12)
  if (!party) for (let k = 0; k < 3; k++) S.flying.push({ x0: a.x, y0: a.y, t: -k * 0.15, c: '#fff', n: 1 })
}

// --- what you catch flies to the tree and lights it
S.flying = S.flying.filter((f) => {
  f.t += dt * 1.15; if (f.t < 0) return true
  const k = Math.min(1, f.t), e = k * k * (3 - 2 * k), x = f.x0 + (tree.x - f.x0) * e, y = f.y0 + (tree.y - f.y0) * e - Math.sin(k * Math.PI) * 130
  g.save(); g.globalCompositeOperation = 'lighter'; const r = 22 - 9 * k, gl = g.createRadialGradient(x, y, 0, x, y, r); gl.addColorStop(0, '#fff'); gl.addColorStop(0.35, f.c); gl.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gl; g.fillRect(x - r, y - r, r * 2, r * 2); g.restore()
  if (k < 1) return true
  S.lit = Math.min(ch.goal, S.lit + f.n); S.sparks.burst(tree.x, tree.y, 12, ['#ffe9a8', f.c], 130, 4)
  return false
})
S.shown = ease(S.shown, party ? 1 : S.lit / ch.goal, 2.5, dt)

// --- tree full: fireworks, bells, the train, everyone cheers; then the next chapter
if (!party && (S.lit >= ch.goal || (now - S.since > 210 && S.lit > 0))) { S.party = now; if (now - S.train > 24) S.train = now; S.flying = []; S.song = now }
if (party) {
  if (now > S.song) { S.song = now + 1.1; S.music.run(4, pick([[0, 2, 4, 5], [4, 5, 7, 9], [9, 7, 5, 4], [5, 4, 2, 5]]), 12) }
  if (Math.random() < dt * 2.4) S.rockets.push({ x: rnd(60, 580), y: rnd(30, 130), t: 0, c: pick(['#ffd166', '#ff5d7a', '#7df0c0', '#8fb8ff', '#ffffff']), a: rnd(0, 1) })
  S.lit = 0
} else if (S.party > 0 && now - S.party >= 15 && S.since < S.party) { S.chapter = (S.chapter + 1) % CHAPTERS.length; S.since = now; S.shown = 0; ch = CHAPTERS[S.chapter] }
S.sparks.draw(g, dt)

// --- a short word now and then, never a page of instructions
const alone = !inputs.a?.people
if (alone) words(g, 'WAVE TO JOIN IN', W / 2, 78 + Math.sin(now * 2) * 5, 50, '#ffe27a')
else if (party) words(g, 'THE TREE IS LIT!', W / 2, 84 + Math.sin(now * 5) * 6, 62, '#ffe27a', Math.min(1, (15 - (now - S.party)) * 0.6))
else { const turn = now % 48; if (turn < 5) words(g, pick1(['CLAP!', 'WHISTLE FOR THE TRAIN', 'CHEER FOR WIND', 'HIGH FIVE A FRIEND'], Math.floor(now / 48)), W / 2, 70, 40, '#fff', Math.min(1, turn, 5 - turn)) }
function pick1(a, n) { return a[n % a.length] }

// --- the sky behind the street (20 times a second is plenty)
if (!S.skyAt || now - S.skyAt > 0.05) {
  const step = now - (S.skyAt || now); S.skyAt = now
  const k = S.sky.g, look = { dusk: ['#24346e', '#8a5a9c', '#f2a177'], night: ['#070d2b', '#132a5e', '#3a5a96'], aurora: ['#04101f', '#0b2a3c', '#1d5a5c'], candy: ['#3b1d5e', '#8c3b86', '#ff9fb2'] }[ch.name]
  const sky = k.createLinearGradient(0, 0, 0, 300); look.forEach((c, i) => sky.addColorStop(i / 2, c)); k.globalAlpha = 1; k.globalCompositeOperation = 'source-over'; k.fillStyle = sky; k.fillRect(0, 0, 640, 360)
  k.fillStyle = '#fff'; for (const s of S.stars) { k.globalAlpha = (ch.name === 'dusk' ? 0.35 : 0.9) * (0.55 + 0.45 * Math.sin(now * 1.7 + s[3] * 7)); k.beginPath(); k.arc(s[0], s[1], s[2], 0, TAU); k.fill() }
  k.globalAlpha = 1; k.fillStyle = '#fff4d6'; k.beginPath(); k.arc(120, 70, 22, 0, TAU); k.fill()
  const glow = Math.max(ch.name === 'aurora' ? 0.75 : 0, 1 - (now - S.sing) / 14)
  if (glow > 0) { k.globalCompositeOperation = 'lighter'; for (let b = 0; b < 3; b++) for (let x = 0; x < 640; x += 8) { const y = 70 + b * 28 + Math.sin(x * 0.012 + now * 0.35 + b * 2) * 30 + Math.sin(x * 0.031 - now * 0.5) * 10, h = 80 + Math.sin(x * 0.05 + now + b) * 24, a = k.createLinearGradient(0, y - h * 0.3, 0, y + h); const c = ['90,255,170', '80,200,255', '190,110,255'][b]; a.addColorStop(0, `rgba(${c},0)`); a.addColorStop(0.35, `rgba(${c},${0.28 * glow})`); a.addColorStop(1, `rgba(${c},0)`); k.fillStyle = a; k.fillRect(x, y - h * 0.3, 8, h * 1.3) } }
  k.globalCompositeOperation = 'lighter'
  S.rockets = S.rockets.filter((r) => { r.t += step; if (r.t > 1.5) return false; k.globalAlpha = 1 - r.t / 1.5; k.fillStyle = r.c; const R = 62 * (1 - Math.exp(-r.t * 3)); for (let i = 0; i < 34; i++) { const a = r.a + (i * TAU) / 17, q = i % 2 ? R : R * 0.6; k.beginPath(); k.arc(r.x + Math.cos(a) * q, r.y + Math.sin(a) * q + r.t * r.t * 14, 2.3, 0, TAU); k.fill() } return true })
  S.sky.tex.needsUpdate = true
}
S.energy *= Math.exp(-dt * 0.25)
S.ov.tex.needsUpdate = true
return { result: { overlay: S.ov.tex, sky: S.sky.tex, ...S.music.step(now), mood: S.joy.map((j) => (party || j > 0 ? 'happy' : 'neutral')), tree: S.shown, party, train: now - S.train, clap: now - S.clap, wind: S.wind, energy: S.energy, day: { dusk: 1, night: 0.55, aurora: 0.6, candy: 0.95 }[ch.name], chapter: ch.name, lit: S.lit, heard: S.heard && now - S.heard.at < 3 ? S.heard.k : '' } }
