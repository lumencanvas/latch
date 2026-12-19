// COOKIE CLASH: one minute, two cookies, grab your gumdrops. a = cast, b = hands, c = sounds, d = any texture
// Everyone starts by lifting both hands. Any gumdrop is 1, a star is 5, coal takes 2, a present freezes the other cookie.
const ROUND = 60, NAMES = ['GINGER', 'COCOA'], TINT = ['#ffb84d', '#ff7eb6']
let S = getState('S')
if (!S && !inputs.d) return { result: null }
if (!S) {
  const drop = (c) => sprite(130, (g, R) => { const r = R * 0.72; g.fillStyle = c; g.strokeStyle = 'rgba(40,15,30,.6)'; g.lineWidth = 6; g.beginPath(); g.arc(0, -r * 0.1, r * 0.8, Math.PI, 0); g.quadraticCurveTo(r * 1.05, r * 0.75, 0, r * 0.75); g.quadraticCurveTo(-r * 1.05, r * 0.75, -r * 0.8, -r * 0.1); g.stroke(); g.fill(); g.fillStyle = 'rgba(255,255,255,.55)'; g.beginPath(); g.ellipse(-r * 0.3, -r * 0.4, r * 0.2, r * 0.3, 0.5, 0, TAU); g.fill() })
  const coal = sprite(130, (g, R) => { g.fillStyle = '#23202a'; g.strokeStyle = '#ff5d3a'; g.lineWidth = 5; g.beginPath(); [0.9, 0.7, 0.95, 0.72, 0.88, 0.7, 0.92].forEach((k, i) => g.lineTo(Math.cos((i / 7) * TAU) * R * 0.72 * k, Math.sin((i / 7) * TAU) * R * 0.72 * k)); g.closePath(); g.fill(); g.stroke() })
  const gift = sprite(150, (g, R) => { const r = R * 0.6; g.lineWidth = 6; g.strokeStyle = 'rgba(40,15,30,.7)'; g.fillStyle = '#3f7bff'; g.fillRect(-r, -r * 0.6, r * 2, r * 1.5); g.strokeRect(-r, -r * 0.6, r * 2, r * 1.5); g.fillStyle = '#fff'; g.fillRect(-r * 0.18, -r * 0.6, r * 0.36, r * 1.5); g.beginPath(); g.ellipse(-r * 0.38, -r * 0.85, r * 0.4, r * 0.22, 0.5, 0, TAU); g.ellipse(r * 0.38, -r * 0.85, r * 0.4, r * 0.22, -0.5, 0, TAU); g.fill(); g.stroke() })
  S = { ov: surface(inputs.d), sky: surface(inputs.d, 64, 36), music: new Music(5), sparks: new Sparks(), ears: {}, mode: 'ready', at: time, score: [0, 0], frozen: [-9, -9], joy: [0, 0], streak: [0, 0], ready: [0, 0], things: [], balls: [], pops: [], dust: Array.from({ length: 90 }, () => ({ x: rnd(0, W), y: rnd(0, H), z: rnd(0.3, 1) })), clap: -99, train: -99, tick: 0, art: { red: drop('#ef3b4e'), green: drop('#2fbf71'), yellow: drop('#ffc93c'), purple: drop('#9b5de5'), star: goldStar(), coal, gift } }
  setState('S', S)
}
const now = time, dt = Math.min(0.05, deltaTime), g = S.ov.g, men = inputs.a?.men || [], hands = inputs.b || [], people = inputs.a?.people || 0
const go = (m) => { S.mode = m; S.at = now }
const age = now - S.at
const heard = listen(inputs.c, S.ears, now)
if (heard.clap || heard.cheer) { S.clap = now; if (S.mode === 'play') for (let i = 0; i < 6; i++) S.things.push(thing('yellow')) } // the crowd can help
if (heard.whistle) S.train = now
function thing(kind) { return { kind, x: rnd(90, W - 90), y: -60 - rnd(0, 120), v: kind === 'star' ? 250 : rnd(130, 210) + (S.mode === 'play' ? age : 0), r: kind === 'star' || kind === 'gift' ? 46 : 38, a: rnd(0, TAU), s: rnd(-2, 2) } }

g.clearRect(0, 0, W, H); g.fillStyle = '#fff'
for (const d of S.dust) { d.y += (30 + 50 * d.z) * dt; d.x += Math.sin(now + d.z * 9) * 12 * dt; if (d.y > H) { d.y = -4; d.x = rnd(0, W) } g.globalAlpha = 0.3 + d.z * 0.4; g.beginPath(); g.arc(d.x, d.y, 1 + d.z * 2, 0, TAU); g.fill() }
g.globalAlpha = 1

const tips = [], heads = [null, null]
men.forEach((m, i) => { const h = hands[i]; S.joy[i] -= dt; if (!m.on || !h) return; if (h.head) heads[i] = project(h.head); for (const s of ['left', 'right']) if (h[s]) tips.push({ i, demo: m.demo, up: h.head && h[s][1] > h.head[1] - 0.1, ...project(h[s]) }) })

if (S.mode === 'ready') {
  words(g, 'COOKIE CLASH', W / 2, 92, 76, '#ffe27a'); words(g, people ? 'BOTH HANDS UP TO START' : 'STEP IN AND PLAY', W / 2, 168 + Math.sin(now * 3) * 4, 40)
  let all = people > 0
  men.forEach((m, i) => { if (!m.on || m.demo) return; const up = tips.filter((t) => t.i === i && t.up).length === 2; S.ready[i] = Math.min(1, Math.max(0, S.ready[i] + (up ? dt : -dt * 0.25))); if (S.ready[i] < 0.9) all = false; const h = heads[i]; if (h) ring(h.x, h.y - 110, 34, S.ready[i], TINT[i]) })
  if (all) { S.score = [0, 0]; S.things = []; S.ready = [0, 0]; S.tick = 0; go('count') }
} else if (S.mode === 'count') {
  const left = 3 - Math.floor(age); if (left !== S.tick && left >= 0) { S.tick = left; S.music.play(2, left ? 0 : 5) }
  if (left > 0) words(g, String(left), W / 2, H / 2 - 60, 190 * (1.25 - (age % 1) * 0.3), '#ffe27a'); else go('play')
} else if (S.mode === 'play') {
  const left = ROUND - age, rush = left < 15
  if (Math.random() < dt * (rush ? 5.5 : 3.2)) { const q = Math.random(); S.things.push(thing(q < 0.07 ? 'star' : q < 0.15 ? 'gift' : q < 0.27 ? 'coal' : pick(['red', 'green', 'yellow', 'purple']))) }
  if (rush) words(g, Math.ceil(left) <= 5 ? String(Math.max(1, Math.ceil(left))) : 'GUMDROP RUSH!', W / 2, 170, 48, '#ff8a70', 0.75 + 0.25 * Math.sin(now * 8))
  if (left <= 0 || (!people && age > 6)) { S.things = []; go(people ? 'win' : 'ready'); if (people) { S.train = now; S.clap = now; const w = S.score[0] === S.score[1] ? 4 : S.score[0] > S.score[1] ? 0 : 1; S.music.run(4, [0, 2, 4, 5, 7, 9, 10], 12); S.joy = w === 4 ? [8, 8] : w ? [0, 8] : [8, 0] } }
} else {
  const d = S.score[0] - S.score[1], w = d ? (d > 0 ? 0 : 1) : -1
  words(g, w < 0 ? 'A TIE! SHARE THE ICING' : `${NAMES[w]} WINS!`, W / 2, 190, w < 0 ? 58 : 86, w < 0 ? '#fff' : TINT[w])
  if (Math.random() < dt * 9) S.sparks.burst(w < 0 ? rnd(200, W - 200) : (heads[w]?.x ?? W / 2) + rnd(-160, 160), rnd(180, 420), 22, [TINT[0], TINT[1], '#fff', '#7df0c0'], 320, 7)
  if (age > 9) go('ready')
}

S.things = S.things.filter((f) => {
  f.y += f.v * dt; f.a += f.s * dt
  if (f.y > H + 60) return false
  for (const t of tips) {
    if (S.mode !== 'play' || now < S.frozen[t.i] || Math.hypot(t.x - f.x, t.y - f.y) > f.r + (t.demo ? 16 : 44)) continue
    const i = t.i, pts = f.kind === 'star' ? 5 : f.kind === 'coal' ? -2 : f.kind === 'gift' ? 0 : 1
    S.score[i] = Math.max(0, S.score[i] + pts)
    S.streak[i] = pts > 0 ? S.streak[i] + 1 : 0
    if (f.kind === 'gift') S.balls.push({ from: i, x: f.x, y: f.y, x0: f.x, y0: f.y, t: 0 })
    else S.pops.push({ x: f.x, y: f.y, text: (pts > 0 ? '+' : '') + pts, c: pts > 0 ? TINT[i] : '#ff5d3a', t: 0 })
    S.sparks.burst(f.x, f.y, pts === 5 ? 50 : 18, f.kind === 'coal' ? ['#ff5d3a', '#666'] : ['#fff', TINT[i]], pts === 5 ? 430 : 260, 6)
    if (f.kind === 'coal') S.music.play(i, -5); else if (pts === 5) S.music.run(i, [5, 7, 9], 12); else S.music.play(i, Math.min(9, S.streak[i] % 10))
    if (pts > 0) S.joy[i] = 1.2
    return false
  }
  g.save(); g.translate(f.x, f.y); g.rotate(f.a * 0.4); g.drawImage(S.art[f.kind], -f.r * 1.3, -f.r * 1.3, f.r * 2.6, f.r * 2.6); g.restore()
  return true
})
S.balls = S.balls.filter((b) => { // a snowball flies to the other cookie
  b.t += dt * 1.8; const o = 1 - b.from, h = heads[o]; if (!h) return false
  const k = Math.min(1, b.t), x = b.x0 + (h.x - b.x0) * k, y = b.y0 + (h.y - b.y0) * k - Math.sin(k * Math.PI) * 160
  g.fillStyle = '#fff'; g.strokeStyle = '#8ec9ee'; g.lineWidth = 5; g.beginPath(); g.arc(x, y, 30, 0, TAU); g.fill(); g.stroke()
  if (k < 1) return true
  S.frozen[o] = now + 2.2; S.sparks.burst(h.x, h.y, 60, ['#fff', '#bfe4ff'], 420, 9); S.music.run(2, [9, 7, 5], 12); return false
})
heads.forEach((h, i) => { if (h && now < S.frozen[i]) { g.save(); g.globalAlpha = 0.5; g.fillStyle = '#a9defa'; g.strokeStyle = '#fff'; g.lineWidth = 8; g.beginPath(); g.roundRect(h.x - 120, h.y - 110, 240, 390, 34); g.fill(); g.globalAlpha = 1; g.stroke(); g.restore(); words(g, 'FROZEN!', h.x, h.y - 145, 34, '#bfe9ff') } })
S.pops = S.pops.filter((p) => { p.t += dt; words(g, p.text, p.x, p.y - p.t * 90, 44, p.c, 1 - p.t); return p.t < 0.95 })
S.sparks.draw(g, dt)
function ring(x, y, r, k, c) { g.lineWidth = 12; g.strokeStyle = 'rgba(28,16,24,.6)'; g.beginPath(); g.arc(x, y, r, 0, TAU); g.stroke(); g.strokeStyle = c; g.beginPath(); g.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + TAU * k); g.stroke() }
if (S.mode === 'play' || S.mode === 'win') [0, 1].forEach((i) => { // score boards sit on the side each cookie is on
  const flip = heads[0] && heads[1] ? heads[0].x > heads[1].x : false, x = (i === 0) !== flip ? 150 : W - 150
  g.fillStyle = 'rgba(28,16,24,.72)'; g.beginPath(); g.roundRect(x - 120, 22, 240, 112, 22); g.fill(); words(g, men[i]?.demo ? 'ROBOT' : NAMES[i], x, 46, 24, TINT[i]); words(g, String(S.score[i]), x, 96, 60)
})
if (S.mode === 'play') ring(W / 2, 74, 44, 1 - age / ROUND, age > ROUND - 15 ? '#ff5d3a' : '#ffe27a')
if (!S.drawn) { const k = S.sky.g, a = k.createLinearGradient(0, 0, 0, 30); a.addColorStop(0, '#14235a'); a.addColorStop(0.6, '#6b4c97'); a.addColorStop(1, '#f0a07c'); k.fillStyle = a; k.fillRect(0, 0, 64, 36); S.sky.tex.needsUpdate = S.drawn = true }
S.ov.tex.needsUpdate = true
return { result: { overlay: S.ov.tex, sky: S.sky.tex, ...S.music.step(now), mood: [0, 1].map((i) => (now < S.frozen[i] ? 'surprised' : S.joy[i] > 0 ? 'happy' : 'neutral')), tree: S.mode === 'play' ? age / ROUND : 1, party: S.mode === 'win', train: now - S.train, clap: now - S.clap, wind: 0, day: 0.8, mode: S.mode, score: S.score } }
