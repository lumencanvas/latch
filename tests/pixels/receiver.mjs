// The receiver for what Chrome records (the pixel check, chrome.ts; the tables in tests/chrome/):
// stores what the page posts to /put?name=<file> in the directory given, on 127.0.0.1:5298 only.
//   node tests/pixels/receiver.mjs native/pixels
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const dir = path.resolve(process.argv[2] ?? 'native/pixels')
fs.mkdirSync(dir, { recursive: true })
http
  .createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Headers', '*')
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
    if (req.method === 'OPTIONS') return res.end()
    const name = new URL(req.url ?? '', 'http://x').searchParams.get('name')
    if (req.method !== 'POST' || !name || !/^[\w.-]+$/.test(name) || name.startsWith('.')) {
      res.statusCode = 400
      return res.end()
    }
    const parts = []
    req.on('data', (c) => parts.push(c))
    req.on('end', () => {
      fs.writeFileSync(path.join(dir, name), Buffer.concat(parts))
      res.end('ok')
    })
  })
  .listen(5298, '127.0.0.1', () => console.log(`receiver on 127.0.0.1:5298 → ${dir}`))
