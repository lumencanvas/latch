import fs from 'node:fs'
const [a, b] = process.argv.slice(2)
const rows = []
for (const f of fs.readdirSync(a).sort((x, y) => parseInt(x) - parseInt(y))) {
  const x = new Float32Array(fs.readFileSync(`${a}/${f}`).buffer.slice(0)), y = new Float32Array(fs.readFileSync(`${b}/${f}`).buffer.slice(0))
  let max = 0, se = 0, ref = 0, diff = 0, nan = 0
  for (let i = 0; i < x.length; i++) { if (Number.isNaN(x[i]) !== Number.isNaN(y[i])) nan++; const d = Math.abs(x[i] - y[i]); if (d > max) max = d; if (d) diff++; se += d * d; ref += x[i] * x[i] }
  rows.push({ unit: f.replace('.f32', ''), identical: diff === 0, differing: diff, maxAbs: +max.toExponential(2), relRmsDb: diff ? +(10 * Math.log10(se / (ref || 1))).toFixed(1) : null, nan })
}
console.table(rows)
console.log('identical', rows.filter((r) => r.identical).length, 'of', rows.length)
