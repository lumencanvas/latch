// The camera as the 3D one sees it: scene point to canvas pixel.
function project(p) {
  const f = [CAM.tx - CAM.x, CAM.ty - CAM.y, CAM.tz - CAM.z], l = Math.hypot(...f); for (let i = 0; i < 3; i++) f[i] /= l
  const rl = Math.hypot(f[2], f[0]), r = [-f[2] / rl, 0, f[0] / rl], u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]]
  const d = [p[0] - CAM.x, p[1] - CAM.y, p[2] - CAM.z], dot = (a) => a[0] * d[0] + a[1] * d[1] + a[2] * d[2]
  const z = Math.max(0.1, dot(f)), k = H / 2 / Math.tan((CAM.fov * Math.PI) / 360)
  return { x: W / 2 + (dot(r) / z) * k, y: H / 2 - (dot(u) / z) * k, k: k / z }
}
