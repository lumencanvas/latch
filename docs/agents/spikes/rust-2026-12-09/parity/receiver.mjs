// Spike: accepts POST /put?name=<file> from the Chrome harness and writes the body to ./chrome/<file>.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'
const dir = path.join(import.meta.dirname, 'chrome'); fs.mkdirSync(dir, { recursive: true })
http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', '*')
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
  if (req.method === 'OPTIONS') return res.end()
  const name = new URL(req.url, 'http://x').searchParams.get('name')
  if (!name || !/^[\w.-]+$/.test(name)) { res.statusCode = 400; return res.end() }
  const parts = []; req.on('data', (c) => parts.push(c)); req.on('end', () => { fs.writeFileSync(path.join(dir, name), Buffer.concat(parts)); res.end('ok') })
}).listen(5298, '127.0.0.1', () => console.log('receiver on 5298'))
