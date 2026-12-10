// 2x2 contact sheet of 1280x720 raw RGBA frames at half size → raw RGBA 1280x720
import fs from 'node:fs'
const [out, ...ins] = process.argv.slice(2)
const W = 1280, H = 720, o = Buffer.alloc(W * H * 4)
ins.forEach((f, k) => { const p = fs.readFileSync(f), ox = (k % 2) * 640, oy = Math.floor(k / 2) * 360
  for (let y = 0; y < 360; y++) for (let x = 0; x < 640; x++) for (let c = 0; c < 4; c++) {
    let s = 0; for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) s += p[((2 * y + dy) * W + 2 * x + dx) * 4 + c]
    o[((oy + y) * W + ox + x) * 4 + c] = c === 3 ? 255 : s >> 2 } })
fs.writeFileSync(out, o)
