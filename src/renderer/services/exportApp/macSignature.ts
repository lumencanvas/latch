/**
 * An ad hoc signature for a Mac app, as `codesign --sign -` makes: Apple silicon runs no program without one,
 * and a downloaded app whose signature doesn't cover its files is called damaged, with no way to open it.
 * It says the app is whole, not who made it, so a Mac asks before it opens one from elsewhere.
 *
 * The formats are Apple's: `cs_blobs.h` (the code directory, its numbers big-endian) and `loader.h`
 * (the program's load commands, little-endian).
 */
const LC_SEGMENT_64 = 0x19
const LC_CODE_SIGNATURE = 0x1d
const CODE_DIRECTORY = 0xfade0c02
const REQUIREMENTS = 0xfade0c01
const CMS = 0xfade0b01
const SIGNATURE = 0xfade0cc0
const VERSION = 0x20400
const AD_HOC = 2
const SHA256 = { size: 32, type: 2 }
const PAGE = { size: 4096, log2: 12 }
/** What a segment ends on in an Apple silicon program; an Intel one may too. */
const SEGMENT = 16384
const HEADER = 88

type Bytes = Uint8Array<ArrayBuffer>
const encode = (text: string): Bytes => new TextEncoder().encode(text)
const digest = async (algorithm: string, bytes: Bytes): Promise<Bytes> => new Uint8Array(await crypto.subtle.digest(algorithm, bytes))
const base64 = (bytes: Bytes): string => btoa(String.fromCharCode(...bytes))
export const xml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** `_CodeSignature/CodeResources`: the hashes of everything in Contents but the program and Info.plist. */
export async function sealResources(files: ReadonlyMap<string, Bytes>): Promise<Bytes> {
  let sha1 = ''
  let sha256 = ''
  for (const [path, bytes] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const key = `<key>${xml(path)}</key>`
    sha1 += `${key}<data>${base64(await digest('SHA-1', bytes))}</data>`
    sha256 += `${key}<dict><key>hash2</key><data>${base64(await digest('SHA-256', bytes))}</data></dict>`
  }
  const rule = (path: string, weight: number, omit = false) =>
    `<key>${path}</key><dict>${omit ? '<key>omit</key><true/>' : ''}<key>weight</key><real>${weight}</real></dict>`
  return encode(
    '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
    `<plist version="1.0"><dict><key>files</key><dict>${sha1}</dict><key>files2</key><dict>${sha256}</dict>` +
    '<key>rules</key><dict><key>^Resources/</key><true/><key>^version.plist$</key><true/></dict>' +
    `<key>rules2</key><dict>${rule('.*\\.dSYM($|/)', 11)}${rule('^(.*/)?\\.DS_Store$', 2000, true)}<key>^.*</key><true/>` +
    `${rule('^Info\\.plist$', 20, true)}${rule('^PkgInfo$', 20, true)}${rule('^Resources/', 20)}</dict></dict></plist>\n`,
  )
}

function blob(magic: number, body: Bytes): Bytes {
  const made = new Uint8Array(8 + body.length)
  const view = new DataView(made.buffer)
  view.setUint32(0, magic)
  view.setUint32(4, made.length)
  made.set(body, 8)
  return made
}

/** `program` (Mach-O, 64-bit, one architecture, signed already) with a signature for the app `id` in place of its own. */
export async function signProgram(program: Bytes, id: string, infoPlist: Bytes, codeResources: Bytes): Promise<Bytes> {
  const was = new DataView(program.buffer, program.byteOffset, program.byteLength)
  if (program.length < 32 || was.getUint32(0, true) !== 0xfeedfacf) throw new Error("the player isn't a Mac's program")
  let signature = 0
  let text = 0
  let linkEdit = 0
  for (let i = 0, at = 32; i < was.getUint32(16, true); i++, at += was.getUint32(at + 4, true)) {
    const command = was.getUint32(at, true)
    if (command === LC_CODE_SIGNATURE) signature = at
    if (command !== LC_SEGMENT_64) continue
    const name = new TextDecoder().decode(program.subarray(at + 8, at + 24)).replace(/\0+$/, '')
    if (name === '__TEXT') text = at
    if (name === '__LINKEDIT') linkEdit = at
  }
  if (!signature || !text || !linkEdit) throw new Error("the player's program has no signature to replace")

  const end = was.getUint32(signature + 8, true)
  const pages = Math.ceil(end / PAGE.size)
  const name = encode(`${id}\0`)
  const requirements = blob(REQUIREMENTS, new Uint8Array(4))
  // Hashes before the pages', counted back from them: Info.plist, the requirements, the resources.
  const special = [infoPlist, requirements, codeResources]
  const hashes = HEADER + name.length + special.length * SHA256.size
  const parts: [slot: number, bytes: Bytes][] = [
    [0, new Uint8Array(hashes + pages * SHA256.size)],
    [2, requirements],
    [0x10000, blob(CMS, new Uint8Array(0))],
  ]
  const index = 12 + parts.length * 8
  const length = parts.reduce((sum, [, bytes]) => sum + bytes.length, index)
  const room = Math.ceil(length / 16) * 16

  const made = new Uint8Array(end + room)
  made.set(program.subarray(0, end))
  const view = new DataView(made.buffer)
  // The program says how long its signature is, in the first page, which is hashed too.
  const linkEditSize = end + room - Number(view.getBigUint64(linkEdit + 40, true))
  view.setUint32(signature + 12, room, true)
  view.setBigUint64(linkEdit + 32, BigInt(Math.ceil(linkEditSize / SEGMENT) * SEGMENT), true)
  view.setBigUint64(linkEdit + 48, BigInt(linkEditSize), true)

  const directory = parts[0][1]
  const d = new DataView(directory.buffer)
  ;[CODE_DIRECTORY, directory.length, VERSION, AD_HOC, hashes, HEADER, special.length, pages, end].forEach((n, i) => d.setUint32(i * 4, n))
  directory.set([SHA256.size, SHA256.type, 0, PAGE.log2], 36)
  d.setBigUint64(64, view.getBigUint64(text + 40, true))
  d.setBigUint64(72, view.getBigUint64(text + 48, true))
  d.setBigUint64(80, 1n) // the app's main program
  directory.set(name, HEADER)
  for (const [i, bytes] of special.entries()) directory.set(await digest('SHA-256', bytes), hashes - (i + 1) * SHA256.size)
  for (let p = 0; p < pages; p++) {
    directory.set(await digest('SHA-256', made.subarray(p * PAGE.size, Math.min(end, (p + 1) * PAGE.size))), hashes + p * SHA256.size)
  }

  view.setUint32(end, SIGNATURE)
  view.setUint32(end + 4, length)
  view.setUint32(end + 8, parts.length)
  let at = index
  for (const [i, [slot, bytes]] of parts.entries()) {
    view.setUint32(end + 12 + i * 8, slot)
    view.setUint32(end + 16 + i * 8, at)
    made.set(bytes, end + at)
    at += bytes.length
  }
  return made
}
