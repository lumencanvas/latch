// A Mac app made from the native player and a flow with only what a browser has (WebCrypto, typed arrays, fflate).
// node mac.mjs <player> <flow.latch> <icon.icns> <out.zip>
import { readFileSync, writeFileSync } from 'node:fs'
import { zipSync, strToU8 } from 'fflate'
const [player, flow, icon, out] = process.argv.slice(2)
const hash = async (alg, b) => new Uint8Array(await crypto.subtle.digest(alg, b))
const b64 = (b) => btoa(String.fromCharCode(...b))
const NAME = 'ZZ Web', ID = 'design.latch.show.zz-web'
const t0 = performance.now()

function blob(magic, body) { const b = new Uint8Array(8 + body.length), v = new DataView(b.buffer); v.setUint32(0, magic); v.setUint32(4, b.length); b.set(body, 8); return b }

/** The program with a new ad hoc signature that covers its Info.plist and its resources. */
async function sign(program, plist, resources) {
  const v = new DataView(program.buffer, program.byteOffset, program.byteLength)
  const ncmds = v.getUint32(16, true); let at = 32, sig, link, text
  for (let i = 0; i < ncmds; i++) {
    const cmd = v.getUint32(at, true), size = v.getUint32(at + 4, true)
    if (cmd === 0x1d) sig = at
    if (cmd === 0x19) { const n = new TextDecoder().decode(program.subarray(at + 8, at + 24)).replace(/\0+$/, ''); if (n === '__LINKEDIT') link = at; if (n === '__TEXT') text = at }
    at += size
  }
  const limit = v.getUint32(sig + 8, true), pages = Math.ceil(limit / 4096)
  const id = strToU8(ID + '\0'), special = 3, head = 88, hashAt = head + id.length + special * 32
  const cdLen = hashAt + pages * 32, reqs = blob(0xfade0c01, new Uint8Array(4)), cms = blob(0xfade0b01, new Uint8Array(0))
  const total = 12 + 3 * 8 + cdLen + reqs.length + cms.length, room = Math.ceil(total / 16) * 16
  const fileoff = Number(v.getBigUint64(link + 40, true)), linkSize = limit + room - fileoff
  v.setUint32(sig + 12, room, true); v.setBigUint64(link + 48, BigInt(linkSize), true); v.setBigUint64(link + 32, BigInt(Math.ceil(linkSize / 16384) * 16384), true)
  const cd = new Uint8Array(cdLen), c = new DataView(cd.buffer)
  ;[0xfade0c02, cdLen, 0x20400, 2, hashAt, head, special, pages, limit].forEach((x, i) => c.setUint32(i * 4, x))
  cd.set([32, 2, 0, 12], 36)
  c.setBigUint64(64, v.getBigUint64(text + 40, true)); c.setBigUint64(72, v.getBigUint64(text + 48, true)); c.setBigUint64(80, 1n)
  cd.set(id, head)
  cd.set(await hash('SHA-256', plist), hashAt - 32); cd.set(await hash('SHA-256', reqs), hashAt - 64); cd.set(await hash('SHA-256', resources), hashAt - 96)
  for (let p = 0; p < pages; p++) cd.set(await hash('SHA-256', program.subarray(p * 4096, Math.min(limit, (p + 1) * 4096))), hashAt + p * 32)
  const made = new Uint8Array(limit + room), m = new DataView(made.buffer); made.set(program.subarray(0, limit))
  let o = limit; const parts = [[0, cd], [2, reqs], [0x10000, cms]]
  m.setUint32(o, 0xfade0cc0); m.setUint32(o + 4, total); m.setUint32(o + 8, 3)
  let pos = 36; parts.forEach(([type, b], i) => { m.setUint32(o + 12 + i * 8, type); m.setUint32(o + 16 + i * 8, pos); made.set(b, o + pos); pos += b.length })
  return made
}
const RULES = `<key>rules</key><dict><key>^Resources/</key><true/><key>^version.plist$</key><true/></dict><key>rules2</key><dict><key>.*\\.dSYM($|/)</key><dict><key>weight</key><real>11</real></dict><key>^(.*/)?\\.DS_Store$</key><dict><key>omit</key><true/><key>weight</key><real>2000</real></dict><key>^.*</key><true/><key>^Info\\.plist$</key><dict><key>omit</key><true/><key>weight</key><real>20</real></dict><key>^PkgInfo$</key><dict><key>omit</key><true/><key>weight</key><real>20</real></dict><key>^Resources/</key><dict><key>weight</key><real>20</real></dict></dict>`
async function seal(files) {
  let one = '', two = ''
  for (const [n, b] of Object.entries(files).sort()) {
    one += `<key>${n}</key><data>${b64(await hash('SHA-1', b))}</data>`
    two += `<key>${n}</key><dict><key>hash2</key><data>${b64(await hash('SHA-256', b))}</data></dict>`
  }
  return strToU8(`<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>files</key><dict>${one}</dict><key>files2</key><dict>${two}</dict>${RULES}</dict></plist>`)
}
const plist = strToU8(`<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleExecutable</key><string>latch</string><key>CFBundleIconFile</key><string>icon.icns</string><key>CFBundleIdentifier</key><string>${ID}</string><key>CFBundleName</key><string>${NAME}</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>1.0</string><key>CFBundleVersion</key><string>1</string><key>LSMinimumSystemVersion</key><string>12.0</string><key>NSHighResolutionCapable</key><true/></dict></plist>`)
const files = { 'Resources/icon.icns': new Uint8Array(readFileSync(icon)), 'Resources/show/flow.latch': new Uint8Array(readFileSync(flow)), 'Resources/show/show.json': strToU8('{}\n') }
const resources = await seal(files)
const program = await sign(new Uint8Array(readFileSync(player)), plist, resources)
const t1 = performance.now()
const root = `${NAME}.app/Contents/`, mode = (m) => ({ os: 3, attrs: ((0o100000 | m) << 16) >>> 0, level: 6 })
const zip = {}
for (const [n, b] of Object.entries(files)) zip[root + n] = [b, mode(0o644)]
zip[root + 'Info.plist'] = [plist, mode(0o644)]; zip[root + '_CodeSignature/CodeResources'] = [resources, mode(0o644)]; zip[root + 'MacOS/latch'] = [program, mode(0o755)]
writeFileSync(out, zipSync(zip))
console.log('signed in', Math.round(t1 - t0), 'ms; packed in', Math.round(performance.now() - t1), 'ms')
