// ---- shared by every HAXMAS script -------------------------------------------------------------
const W = 1280, H = 720, TAU = Math.PI * 2
const rnd = (a, b) => a + Math.random() * (b - a)
const pick = (a) => a[Math.floor(Math.random() * a.length)]
const ease = (v, to, rate, dt) => v + (to - v) * (1 - Math.exp(-rate * dt))

// A canvas to draw on, as a texture the visual nodes accept (its class comes from a wired texture).
function surface(seed, w = W, h = H) {
  const canvas = new OffscreenCanvas(w, h)
  const tex = new seed.constructor(canvas)
  tex.minFilter = tex.magFilter = 1006
  tex.generateMipmaps = false
  return { canvas, g: canvas.getContext('2d'), tex }
}

// Everyone in view. Without the People output (latch.design today) this is the one tracked person.
function everyone(people, landmarks, world) {
  if (Array.isArray(people) && people.length) return people
  if (Array.isArray(landmarks) && landmarks.length >= 33) return [{ id: 0, landmarks, worldLandmarks: world || [] }]
  return []
}

// Torso centre and length in the camera image (0 to 1).
function torso(lm) {
  const x = (lm[11].x + lm[12].x + lm[23].x + lm[24].x) / 4, y = (lm[11].y + lm[12].y + lm[23].y + lm[24].y) / 4
  return { x, y, size: Math.max(0.04, Math.hypot(lm[11].x + lm[12].x - lm[23].x - lm[24].x, lm[11].y + lm[12].y - lm[23].y - lm[24].y) / 2) }
}

// A made-up body in MediaPipe world coordinates. Arm angles: 0 hangs down, PI points up.
function puppet(t, style) {
  const p = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 1 }))
  const set = (i, x, y, z = 0) => { p[i].x = x; p[i].y = y; p[i].z = z }
  const bob = Math.sin(t * 4) * 0.02, lean = Math.sin(t * 2) * 0.05
  set(0, lean, -0.66 + bob, -0.12); set(7, 0.07 + lean, -0.67 + bob); set(8, -0.07 + lean, -0.67 + bob)
  set(11, 0.18 + lean * 0.7, -0.5 + bob); set(12, -0.18 + lean * 0.7, -0.5 + bob); set(23, 0.1, 0); set(24, -0.1, 0)
  const a = style === 'wave' ? [2.5 + Math.sin(t * 6) * 0.45, 0.5 + Math.sin(t * 2) * 0.2]
    : style === 'up' ? [2.9, 2.9]
    : style === 'angel' ? [1.6 + Math.sin(t * 2.2) * 1.45, 1.6 + Math.sin(t * 2.2) * 1.45]
    : style === 'grab' ? [1.7 + Math.sin(t * 3.1) * 1.2, 1.7 + Math.sin(t * 2.3 + 1) * 1.2]
    : [1.6 + Math.sin(t * 3) * 1.1, 1.6 - Math.sin(t * 3) * 1.1]
  ;[[11, 13, 15, 19, 1, a[0]], [12, 14, 16, 20, -1, a[1]]].forEach(([s, e, w, f, side, k]) => {
    const dx = Math.sin(k) * side, dy = Math.cos(k), S = p[s]
    set(e, S.x + dx * 0.26, S.y + dy * 0.26); set(w, S.x + dx * 0.5, S.y + dy * 0.5, -0.05); set(f, S.x + dx * 0.58, S.y + dy * 0.58, -0.05)
  })
  const st = style === 'angel' ? 0 : Math.sin(t * 4) * 0.08, split = style === 'angel' ? 0.14 + Math.sin(t * 2.2) * 0.14 : 0
  ;[[23, 25, 27, 31, 1], [24, 26, 28, 32, -1]].forEach(([h, k, n, f, side]) => {
    const lift = Math.max(0, st * side)
    set(k, p[h].x + side * (0.05 + split * 0.5), 0.4 - lift, -lift); set(n, p[h].x + side * (0.07 + split), 0.8 - lift); set(f, p[h].x + side * (0.07 + split), 0.86 - lift, -0.1)
  })
  return p
}

// Fill in what the camera can't see (feet below the frame, an arm behind the back) so nobody T-poses.
function complete(world) {
  if (!world || world.length < 33) return puppet(0, 'sway')
  const p = world.map((q) => ({ x: q.x, y: q.y, z: q.z, visibility: q.visibility === undefined ? 1 : q.visibility }))
  const seen = (i) => p[i].visibility > 0.5
  const put = (i, from, dx, dy) => { p[i] = { x: p[from].x + dx, y: p[from].y + dy, z: p[from].z, visibility: 1 } }
  const side = p[11].x >= p[12].x ? 1 : -1
  ;[[11, 13, 15, 19, side], [12, 14, 16, 20, -side]].forEach(([s, e, w, f, d]) => {
    if (!seen(e)) put(e, s, d * 0.08, 0.25)
    if (!seen(w)) put(w, e, d * 0.03, 0.24)
    if (!seen(f)) put(f, w, 0, 0.08)
  })
  if (!seen(23) || !seen(24)) { put(23, 11, -side * 0.06, 0.5); put(24, 12, side * 0.06, 0.5) }
  ;[[23, 25, 27, 31, side], [24, 26, 28, 32, -side]].forEach(([h, k, n, f, d]) => {
    if (!seen(k)) put(k, h, d * 0.02, 0.4)
    if (!seen(n)) put(n, k, 0, 0.4)
    if (!seen(f)) put(f, n, 0, 0.06)
  })
  return p
}

// What the Audio Classifier heard, as one-shot events with a rest after each.
const SOUNDS = {
  clap: [['Clapping', 'Applause', 'Hands'], 0.2],
  whistle: [['Whistling', 'Whistle'], 0.18],
  laugh: [['Laughter', 'Giggle', 'Chuckle, chortle', 'Belly laugh', 'Baby laughter'], 0.25],
  cheer: [['Cheering', 'Shout', 'Yell', 'Children shouting', 'Screaming', 'Whoop'], 0.3],
  sing: [['Singing', 'Child singing', 'Humming'], 0.4],
}
function listen(scores, st, now, rest = 5) {
  const heard = {}
  if (!scores || typeof scores !== 'object') return heard
  for (const k in SOUNDS) {
    const [names, level] = SOUNDS[k]
    const v = Math.max(0, ...names.map((n) => Number(scores[n]) || 0))
    const up = v > level
    if (up && !st[k + 'Up'] && now - (st[k + 'At'] ?? -99) > rest) { heard[k] = true; st[k + 'At'] = now }
    st[k + 'Up'] = up
  }
  return heard
}

// Bells that can't clash: every note comes from one pentatonic scale and lands on a sixteenth.
const SCALE = [0, 2, 4, 7, 9]
class Music {
  constructor(voices) { this.q = Array.from({ length: voices }, () => []); this.next = 0; this.root = 60; this.chordAt = 0; this.bar = -1; this.out = {} }
  degree(d, base = 12) { return this.root + base + SCALE[((d % 5) + 5) % 5] + 12 * Math.floor(d / 5) }
  play(voice, d, base) { const q = this.q[voice]; if (q.length < 3) q.push(this.degree(d, base)) }
  run(voice, degrees, base) { this.q[voice] = degrees.map((d) => this.degree(d, base)) }
  step(now) {
    const o = this.out
    for (let v = 0; v < this.q.length; v++) o['t' + v] = 0
    o.chordOn = 0
    if (now < this.next) return o
    this.next = Math.max(now, this.next + 0.134)
    if (now - this.next > 0.3) this.next = now
    this.q.forEach((q, v) => { if (q.length) { o['n' + v] = q.shift(); o['t' + v] = 1 } })
    if (now >= this.chordAt) {
      this.chordAt = now + 4.29
      this.bar = (this.bar + 1) % 4
      o.chord = [[0, 7, 16], [-3, 4, 12], [-7, 5, 9], [-5, 2, 11]][this.bar].map((n) => this.root + n)
      o.chordOn = 1
    }
    return o
  }
}

class Sparks {
  constructor() { this.list = [] }
  burst(x, y, n, colors, speed = 260, size = 5, gravity = 260) {
    for (let i = 0; i < n && this.list.length < 700; i++) {
      const a = rnd(0, TAU), s = speed * Math.sqrt(Math.random())
      this.list.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, r: rnd(0.5, 1.3) * size, c: pick(colors), life: rnd(0.5, 1.2), age: 0, g: gravity })
    }
  }
  draw(g, dt) {
    g.save(); g.globalCompositeOperation = 'lighter'
    this.list = this.list.filter((p) => {
      p.age += dt; if (p.age > p.life) return false
      p.vy += p.g * dt; p.vx *= 1 - dt; p.x += p.vx * dt; p.y += p.vy * dt
      const k = 1 - p.age / p.life
      g.globalAlpha = k; g.fillStyle = p.c
      g.beginPath(); g.arc(p.x, p.y, p.r * (0.4 + k * 0.6), 0, TAU); g.fill()
      return true
    })
    g.restore()
  }
}

function sprite(size, draw) { const c = new OffscreenCanvas(size, size), g = c.getContext('2d'); g.translate(size / 2, size / 2); draw(g, size / 2); return c }
function snowflake(kind) {
  return sprite(160, (g, R) => {
    const r = R * 0.8
    const halo = g.createRadialGradient(0, 0, 0, 0, 0, R); halo.addColorStop(0, 'rgba(190,230,255,.55)'); halo.addColorStop(1, 'rgba(190,230,255,0)')
    g.fillStyle = halo; g.fillRect(-R, -R, R * 2, R * 2)
    g.lineCap = 'round'
    for (const [col, lw] of [['rgba(70,130,200,.9)', 13], ['#ffffff', 7]]) {
      g.strokeStyle = col; g.lineWidth = lw
      for (let i = 0; i < 6; i++) {
        g.save(); g.rotate((i * TAU) / 6); g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -r)
        for (const [at, len] of [[[0.45, 0.28], [0.75, 0.2]], [[0.35, 0.2], [0.6, 0.32]], [[0.55, 0.4], [0.8, 0.14]]][kind % 3]) { g.moveTo(-len * r * 0.8, -(at + len * 0.6) * r); g.lineTo(0, -at * r); g.lineTo(len * r * 0.8, -(at + len * 0.6) * r) }
        g.stroke(); g.restore()
      }
    }
  })
}
function peppermint(a = '#e5243f') {
  return sprite(140, (g, R) => {
    const r = R * 0.72
    g.fillStyle = '#fff'; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill(); g.fillStyle = a
    for (let i = 0; i < 6; i++) { g.beginPath(); g.moveTo(0, 0); const t = (i * TAU) / 6; g.quadraticCurveTo(Math.cos(t - 0.3) * r * 0.6, Math.sin(t - 0.3) * r * 0.6, Math.cos(t) * r, Math.sin(t) * r); g.arc(0, 0, r, t, t + TAU / 12); g.quadraticCurveTo(Math.cos(t + 0.2) * r * 0.6, Math.sin(t + 0.2) * r * 0.6, 0, 0); g.fill() }
    g.strokeStyle = 'rgba(90,20,30,.55)'; g.lineWidth = 5; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.stroke()
  })
}
function starShape(g, r, points = 5, inner = 0.48) { g.beginPath(); for (let i = 0; i < points * 2; i++) { const a = (i * Math.PI) / points - Math.PI / 2, k = i % 2 ? r * inner : r; g.lineTo(Math.cos(a) * k, Math.sin(a) * k) } g.closePath() }
const goldStar = () => sprite(150, (g, R) => {
  const halo = g.createRadialGradient(0, 0, 0, 0, 0, R); halo.addColorStop(0, 'rgba(255,220,110,.8)'); halo.addColorStop(1, 'rgba(255,200,60,0)')
  g.fillStyle = halo; g.fillRect(-R, -R, R * 2, R * 2)
  g.lineJoin = 'round'; g.fillStyle = '#ffd23f'; g.strokeStyle = '#a8620a'; g.lineWidth = 6; starShape(g, R * 0.66); g.stroke(); g.fill()
})
function words(g, text, x, y, size, color = '#fff', alpha = 1) {
  g.save(); g.globalAlpha = alpha; g.font = `900 ${size}px "Arial Black", "Archivo Black", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.lineJoin = 'round'; g.strokeStyle = 'rgba(28,16,24,.85)'; g.lineWidth = size * 0.22; g.strokeText(text, x, y); g.fillStyle = color; g.fillText(text, x, y); g.restore()
}
// ---- end of the shared part ---------------------------------------------------------------------
