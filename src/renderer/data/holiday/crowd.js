// CROWD: each person's joints on the screen, mirrored, smoothed, in pixels. a = People, b, c = one person's landmarks
const now = time, dt = Math.min(0.1, deltaTime), M = getState('M') || {}
setState('M', M)
const J = { head: 0, ls: 11, rs: 12, le: 13, re: 14, lw: 15, rw: 16, lh: 23, rh: 24, lk: 25, rk: 26, la: 27, ra: 28 }
for (const p of everyone(inputs.a, inputs.b, inputs.c)) {
  const m = (M[p.id] ??= { id: p.id, born: now, j: {} })
  m.seen = now
  for (const k in J) {
    const l = p.landmarks[J[k]], x = (1 - l.x) * W, y = l.y * H, o = m.j[k]
    if (!o) m.j[k] = { x, y, vx: 0, vy: 0, ok: 1 }
    else { const nx = ease(o.x, x, 18, dt), ny = ease(o.y, y, 18, dt); o.vx = (nx - o.x) / Math.max(dt, 0.008); o.vy = (ny - o.y) / Math.max(dt, 0.008); o.x = nx; o.y = ny; o.ok = (l.visibility ?? 1) > 0.4 ? 1 : 0 }
  }
  m.size = Math.max(40, Math.hypot(m.j.ls.x + m.j.rs.x - m.j.lh.x - m.j.rh.x, m.j.ls.y + m.j.rs.y - m.j.lh.y - m.j.rh.y) / 2)
}
for (const k in M) if (now - M[k].seen > 0.6) delete M[k]
return { result: Object.values(M) }
