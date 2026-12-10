import fs from 'node:fs'
const rows = []
for (const f of fs.readdirSync('chrome').filter((f) => f.endsWith('.json'))) {
  const n = f.slice(0, -5)
  if (!fs.existsSync(`wgpu/${n}.rgba`)) { rows.push({ n, status: 'no render' }); continue }
  const a = fs.readFileSync(`chrome/${n}.rgba`), b = fs.readFileSync(`wgpu/${n}.rgba`)
  let max = 0, sum = 0, over2 = 0, over16 = 0
  for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d > max) max = d; sum += d; if (d > 2) over2++; if (d > 16) over16++ }
  const ch = a.length
  rows.push({ n, max, mean: +(sum / ch).toFixed(3), pctOver2: +(100 * over2 / ch).toFixed(2), pctOver16: +(100 * over16 / ch).toFixed(2), missing: fs.readFileSync(`wgpu/${n}.err`, 'utf8').trim().split('\n').filter(Boolean).join('; ') })
}
rows.sort((x, y) => (y.max ?? 999) - (x.max ?? 999))
console.table(rows)
fs.writeFileSync('diff.json', JSON.stringify(rows, null, 1))
