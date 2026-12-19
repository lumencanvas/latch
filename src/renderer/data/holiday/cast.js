// CAST: gives each person in front of the camera their own gingerbread man.
// a = People, b = Landmarks, c = World Landmarks (b and c are for a LATCH without People)
// Nobody there? One cookie dances by itself to show what to do.
const C = getState('C') || { slots: [0, 1, 2, 3].map((i) => ({ i, on: false, pop: 0, x: 0, base: null, jump: 0, seen: -9 })), empty: 0 }
setState('C', C)
const now = time, dt = Math.min(0.1, deltaTime)
const list = everyone(inputs.a, inputs.b, inputs.c).filter((p) => p.id < SLOTS)
C.empty = list.length ? 0 : C.empty + dt

for (const p of list) {
  const s = C.slots[p.id], t = torso(p.landmarks)
  const x = CENTER + (0.5 - t.x) * SPAN
  if (!s.on) { s.on = true; s.x = x; s.base = t.y; s.born = now }
  s.seen = now; s.demo = false
  s.x = ease(s.x, x, 9, dt)
  s.base = ease(s.base, t.y, t.y > s.base ? 3 : 0.4, dt) // the floor: sinks fast, rises slowly
  s.jump = ease(s.jump, Math.min(1.1, Math.max(0, ((s.base - t.y) / t.size) * 0.9 - 0.06)), 16, dt)
  s.lm = complete(p.worldLandmarks)
}
for (const s of C.slots) if (s.on && !s.demo && now - s.seen > 0.7) { s.on = false; s.jump = 0 }

const real = C.slots.filter((s) => s.on && !s.demo).length
for (const d of DEMO) {
  const s = C.slots[d.slot], wanted = !(s.on && !s.demo) && real < d.below && (real > 0 || C.empty > 1.5)
  if (wanted) { s.on = true; s.demo = true; s.x = ease(s.x || d.x, d.x + Math.sin(now * 0.5) * d.roam, 2, dt); s.lm = puppet(now + d.slot, d.style === 'wave' && Math.floor(now / 5) % 2 ? 'sway' : d.style); s.jump = Math.max(0, Math.sin(now * 4)) * 0.12 }
  else if (s.demo) { s.on = false; s.demo = false }
}
// Keep cookies from standing inside each other.
const on = C.slots.filter((s) => s.on).sort((a, b) => a.x - b.x)
for (let i = 1; i < on.length; i++) { const gap = GAP - (on[i].x - on[i - 1].x); if (gap > 0) { on[i].x += gap / 2; on[i - 1].x -= gap / 2 } }

const men = C.slots.map((s) => {
  s.pop = ease(s.pop, s.on ? 1 : 0, s.on ? 7 : 12, dt)
  const wobble = s.on && s.born && now - s.born < 1 ? 1 + Math.sin((now - s.born) * 18) * 0.15 * (1 - (now - s.born)) : 1
  const big = Math.max(0.001, s.pop * SCALE_UP)
  return { on: s.on, demo: !!s.demo, x: s.x, y: FLOOR + s.jump * 1.3, z: FRONT - s.i * 0.06, sx: big / Math.sqrt(wobble), sy: big * wobble, lm: s.on ? s.lm : [], jump: s.jump }
})
return { result: { men, people: real } }
