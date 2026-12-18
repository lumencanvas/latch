// Reference renders for latch-three's tests (tests/render.rs) from LATCH's own three.js
// (node_modules/three, r187) in Chrome: `node server.mjs`, then open http://127.0.0.1:8791/ in
// Chrome. The page renders each scene of scenes.mjs with r187's WebGPURenderer (the source of
// three.c's programs) and with the classic WebGLRenderer (what LATCH's app draws with) and posts
// the pixels, which land here as <scene>.webgpu.png and <scene>.webgl.png.
import { createServer } from 'node:http';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, normalize, extname, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, crc32 } from 'node:zlib';
const HERE = dirname(fileURLToPath(import.meta.url));
const THREE = resolve(HERE, '../../../../node_modules/three');
const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html' };

/** RGBA rows, top first, as a PNG. */
function png(rgba, w, h) {
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (1 + w * 4) + 1, y * w * 4, (y + 1) * w * 4);
  const chunk = (type, data) => {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0);
    b.write(type, 4, 'latin1');
    data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
    return b;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (b, t) => { res.writeHead(200, { 'Content-Type': t, 'Cache-Control': 'no-store' }); res.end(b); };
  if (req.method === 'POST' && url.pathname === '/save') {
    const name = url.searchParams.get('name').replace(/[^a-z0-9_.-]/gi, '');
    const [w, h] = [+url.searchParams.get('w'), +url.searchParams.get('h')];
    const parts = [];
    req.on('data', (c) => parts.push(c));
    req.on('end', () => { writeFileSync(join(HERE, name + '.png'), png(Buffer.concat(parts), w, h)); send('ok', 'text/plain'); });
    return;
  }
  let f;
  if (url.pathname === '/') f = join(HERE, 'page.html');
  else if (url.pathname.startsWith('/three/')) f = join(THREE, normalize(url.pathname.slice(7)));
  else f = join(HERE, normalize(url.pathname.slice(1)));
  if (!existsSync(f)) { res.writeHead(404); res.end(); return; }
  send(readFileSync(f), MIME[extname(f)] || 'application/octet-stream');
}).listen(8791, '127.0.0.1', () => console.log('http://127.0.0.1:8791/'));
