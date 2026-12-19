// SNOW ANGELS. a = crowd, c = sounds, d = any texture
let S = getState('S')
if (!S && !inputs.d) return { result: null }
if (!S) {
  S = { ov: surface(inputs.d), snow: surface(inputs.d, 640, 360), music: new Music(5), sparks: new Sparks(), ears: {}, who: {}, angels: [], count: 0, hue: 0, to: 0, dust: Array.from({ length: 80 }, () => ({ x: rnd(0, W), y: rnd(0, H), z: rnd(0.3, 1) })), heal: 0, fresh: -9 }
  S.snow.g.fillStyle = '#fff'; S.snow.g.fillRect(0, 0, 640, 360); setState('S', S)
}
const now = time, dt = Math.min(0.05, deltaTime), g = S.ov.g, k = S.snow.g, crowd = Array.isArray(inputs.a) ? inputs.a : []
const heard = listen(inputs.c, S.ears, now, 4)
if (heard.clap || heard.cheer) { S.fresh = now; S.music.run(3, [9, 7, 5, 4, 2, 0], 12) } // a clap shakes down fresh snow
if (heard.whistle || heard.sing || heard.laugh) S.to += 1.2
// New snow slowly fills old prints, faster when nobody is there.
S.heal += dt * (now - S.fresh < 1.5 ? 45 : crowd.length ? 3 : 7)
while (S.heal > 1) { S.heal -= 1; k.globalAlpha = 0.03; k.fillStyle = '#fff'; k.fillRect(0, 0, 640, 360) }
g.clearRect(0, 0, W, H)

for (const m of crowd) {
  const c = GLOW[m.id % 6], j = m.j, st = (S.who[m.id] ??= { arms: new Set(), legs: new Set(), next: 0, rest: 0 })
  // press the body into the snow
  k.save(); k.scale(0.5, 0.5); k.strokeStyle = k.fillStyle = '#000'; for (const [grow, a] of [[1.35, 2], [1.2, 4], [1, 7]]) { k.globalAlpha = Math.min(1, dt * a); figure(k, m, grow) } k.restore()
  // which part of the fan each arm and leg has swept
  const down = (s, w) => Math.atan2(Math.abs(w.x - s.x), w.y - s.y) / Math.PI
  for (const [n, s, w] of [['L', j.ls, j.lw], ['R', j.rs, j.rw]]) if (w.ok && Math.hypot(w.x - s.x, w.y - s.y) > m.size * 0.5) st.arms.add(n + Math.min(5, Math.floor(down(s, w) * 6.6)))
  const spread = j.la.ok && j.ra.ok ? Math.abs(j.la.x - j.ra.x) / m.size : 0
  if (spread) st.legs.add(spread > 0.95 ? 'wide' : spread < 0.65 ? 'near' : 'mid')
  for (const [w, hi] of [[j.lw, 1], [j.rw, 0]]) if (w.ok) { const v = Math.hypot(w.vx, w.vy); if (v > 240 && now > st.next) { st.next = now + 0.22; S.music.play(m.id % 4, Math.round((1 - w.y / H) * 10) - hi) } if (v > 150 && Math.random() < dt * 30) S.sparks.burst(w.x, w.y, 2, ['#fff', '#d7ecff', c], 90, 4, 60) }
  const legsOk = st.legs.has('wide') && st.legs.has('near'), seeLegs = j.la.ok && j.ra.ok, done = Math.min(1, (st.arms.size + (seeLegs ? (legsOk ? 3 : 0) : 3)) / 11)
  // the wings fill with light as you sweep
  g.save(); g.globalCompositeOperation = 'lighter'; g.strokeStyle = c; g.lineCap = 'round'
  for (const [n, s, sg] of [['L', j.ls, -1], ['R', j.rs, 1]]) { const dir = Math.sign((n === 'L' ? j.ls.x - j.rs.x : j.rs.x - j.ls.x)) || sg; for (let i = 0; i < 6; i++) if (st.arms.has(n + i)) { const a = ((i + 0.5) / 6.6) * Math.PI; g.globalAlpha = 0.3 + 0.12 * Math.sin(now * 4 + i); g.lineWidth = m.size * 0.16; g.beginPath(); g.moveTo(s.x + dir * Math.sin(a) * m.size * 0.35, s.y + Math.cos(a) * m.size * 0.35); g.lineTo(s.x + dir * Math.sin(a) * m.size * 1.15, s.y + Math.cos(a) * m.size * 1.15); g.stroke() } }
  g.restore()
  // soft rim so you can tell which one is you
  g.save(); g.globalAlpha = 0.55; g.fillStyle = c; g.beginPath(); g.arc(j.head.x, j.head.y, m.size * 0.2, 0, TAU); g.fill(); for (const w of [j.lw, j.rw]) if (w.ok) { g.beginPath(); g.arc(w.x, w.y, m.size * 0.13, 0, TAU); g.fill() } g.restore()
  if (done >= 1 && now > st.rest) {
    S.angels.push({ x: (j.ls.x + j.rs.x) / 2, y: (j.ls.y + j.lh.y) / 2, s: m.size, c, t: 0 }); S.count++; S.to += 0.5; st.arms.clear(); st.legs.clear(); st.rest = now + 3
    S.music.run(4, [0, 2, 4, 7], 0); S.music.run(m.id % 4, [4, 5, 7, 9, 10], 12); S.sparks.burst(j.head.x, j.head.y, 90, ['#ffe9a8', '#fff', c], 420, 7, 40)
  }
}
for (const id in S.who) if (!crowd.some((m) => String(m.id) === id)) delete S.who[id]

// finished angels lift out of the snow and fly off
S.angels = S.angels.filter((a) => {
  a.t += dt; const u = a.t, y = a.y - Math.max(0, u - 1) ** 2 * 34, s = a.s * 0.8 * (1 + u * 0.03), flap = Math.sin(u * 5) * 0.22 * Math.min(1, u), al = Math.min(1, u * 2, (7 - u) * 0.8)
  g.save(); g.translate(a.x + Math.sin(u * 1.3) * 24, y); g.globalAlpha = Math.max(0, al); const halo = g.createRadialGradient(0, 0, 0, 0, 0, s * 2.1); halo.addColorStop(0, a.c); halo.addColorStop(1, 'rgba(255,255,255,0)'); g.globalAlpha *= 0.55; g.fillStyle = halo; g.fillRect(-s * 2.1, -s * 2.1, s * 4.2, s * 4.2); g.globalAlpha /= 0.55; 
  // wings: three rows of feathers sweeping up and out
  for (const d of [-1, 1]) {
    g.save(); g.scale(d, 1); g.translate(s * 0.1, -s * 0.3); g.rotate(-flap)
    for (const [n, len, wide, tone] of [[7, 1.45, 0.17, '#cfe6ff'], [6, 1.08, 0.15, '#e6f2ff'], [5, 0.7, 0.13, '#ffffff']]) for (let i = 0; i < n; i++) {
      const at = -0.85 + (i / (n - 1)) * 1.5, l = s * len * (1 - (i / (n - 1)) * 0.45)
      g.save(); g.rotate(at); g.fillStyle = tone; g.strokeStyle = 'rgba(110,150,205,.55)'; g.lineWidth = Math.max(1.5, s * 0.014); g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(l * 0.4, -s * wide, l, -s * wide, l, 0); g.bezierCurveTo(l * 0.95, s * wide * 0.7, l * 0.4, s * wide * 0.6, 0, 0); g.fill(); g.stroke(); g.restore()
    }
    g.restore()
  }
  const robe = g.createLinearGradient(0, -s * 0.4, 0, s * 1.2); robe.addColorStop(0, '#fffdf4'); robe.addColorStop(1, a.c); g.fillStyle = robe
  g.beginPath(); g.moveTo(0, -s * 0.5); g.bezierCurveTo(s * 0.34, -s * 0.4, s * 0.26, s * 0.3, s * 0.56, s * 1.02); g.bezierCurveTo(s * 0.3, s * 1.2, -s * 0.3, s * 1.2, -s * 0.56, s * 1.02); g.bezierCurveTo(-s * 0.26, s * 0.3, -s * 0.34, -s * 0.4, 0, -s * 0.5); g.fill()
  g.fillStyle = '#ffe9cf'; g.beginPath(); g.arc(0, -s * 0.66, s * 0.27, 0, TAU); g.fill(); g.fillStyle = g.strokeStyle = '#4a3340'; g.beginPath(); g.arc(-s * 0.09, -s * 0.68, s * 0.026, 0, TAU); g.arc(s * 0.09, -s * 0.68, s * 0.026, 0, TAU); g.fill(); g.lineWidth = s * 0.022; g.beginPath(); g.arc(0, -s * 0.63, s * 0.08, 0.3, Math.PI - 0.3); g.stroke()
  g.strokeStyle = '#ffd34d'; g.lineWidth = s * 0.07; g.beginPath(); g.ellipse(0, -s * 1.02, s * 0.25, s * 0.08, 0, 0, TAU); g.stroke(); g.restore()
  if (Math.random() < dt * 20) S.sparks.burst(a.x + rnd(-1, 1) * s, y + rnd(0, 1) * s, 2, ['#ffe9a8', '#fff'], 60, 4, 90)
  return u < 7
})
g.fillStyle = '#fff'; const storm = now - S.fresh < 2 ? 6 : 1
for (const d of S.dust) { d.y += (24 + 50 * d.z) * dt * storm; d.x += Math.sin(now * 0.8 + d.z * 9) * 12 * dt; if (d.y > H) { d.y = -4; d.x = rnd(0, W) } g.globalAlpha = 0.4 + d.z * 0.5; g.beginPath(); g.arc(d.x, d.y, 1 + d.z * 2.2, 0, TAU); g.fill() }
g.globalAlpha = 1; S.sparks.draw(g, dt)
if (!crowd.length) words(g, 'MAKE A SNOW ANGEL', W / 2, 92 + Math.sin(now * 2) * 5, 52)
else if (S.count) words(g, `${S.count} ${S.count === 1 ? 'ANGEL' : 'ANGELS'}`, W - 130, H - 40, 28, '#fff', 0.8)
S.hue = ease(S.hue, S.to + now / 80, 0.7, dt)
S.ov.tex.needsUpdate = S.snow.tex.needsUpdate = true
return { result: { overlay: S.ov.tex, snow: S.snow.tex, hue: S.hue, ...S.music.step(now), count: S.count, sweep: Object.values(S.who).map((w) => w.arms.size), heard: Object.keys(heard).join() } }
