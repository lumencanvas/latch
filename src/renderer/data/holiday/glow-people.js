// A soft round figure for each person: no camera picture is ever shown or kept.
const GLOW = ['#ffd166', '#ff7eb6', '#7df0c0', '#8fb8ff', '#c79bff', '#ff9d6c']
const LIMBS = [['ls', 'le', 0.24], ['le', 'lw', 0.2], ['rs', 're', 0.24], ['re', 'rw', 0.2], ['lh', 'lk', 0.28], ['lk', 'la', 0.22], ['rh', 'rk', 0.28], ['rk', 'ra', 0.22]]
function figure(g, m, grow = 1) { // in the current strokeStyle and fillStyle
  const j = m.j, s = m.size, dot = (p, r) => { g.beginPath(); g.arc(p.x, p.y, s * r * grow, 0, TAU); g.fill() }
  g.lineCap = g.lineJoin = 'round'
  for (const [a, b, w] of LIMBS) if (j[a].ok && j[b].ok) { g.lineWidth = s * w * grow; g.beginPath(); g.moveTo(j[a].x, j[a].y); g.lineTo(j[b].x, j[b].y); g.stroke() }
  for (const k of ['lw', 'rw']) if (j[k].ok) dot(j[k], 0.17) // mittens and boots
  for (const k of ['la', 'ra']) if (j[k].ok) dot(j[k], 0.19)
  // a pear-shaped body
  const mid = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
  const top = mid(j.ls, j.rs, 0.5), low = mid(j.lh, j.rh, 0.5), half = Math.max(s * 0.2, Math.hypot(j.ls.x - j.rs.x, j.ls.y - j.rs.y) * 0.42)
  const a = Math.atan2(low.y - top.y, low.x - top.x) - Math.PI / 2
  g.save(); g.translate(top.x, top.y); g.rotate(a); g.scale(grow, grow); const L = Math.hypot(low.x - top.x, low.y - top.y) / grow
  g.beginPath(); g.moveTo(0, -s * 0.16); g.bezierCurveTo(half * 1.5, -s * 0.16, half * 1.15, L * 0.5, half * 1.35, L * 0.95); g.bezierCurveTo(half * 1.2, L * 1.3, -half * 1.2, L * 1.3, -half * 1.35, L * 0.95); g.bezierCurveTo(-half * 1.15, L * 0.5, -half * 1.5, -s * 0.16, 0, -s * 0.16); g.fill(); g.restore()
  dot(j.head, 0.42)
}
