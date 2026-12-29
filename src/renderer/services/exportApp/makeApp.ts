/**
 * A flow as a program of its own, zipped: the player with the show in it, laid out as `latch export` does
 * (`native/crates/latch-cli/src/export.rs`). Run in a worker: it's tens of MB to unzip, sign and zip again.
 */
import { unzipSync, Zip, ZipDeflate, ZipPassThrough, zipSync } from 'fflate'
import INFO_PLIST from '../../../../native/export/Info.plist?raw'
import { sealResources, signProgram, xml } from './macSignature'
import type { AppSystem } from './parts'

type Bytes = Uint8Array<ArrayBuffer>

export interface AppOrder {
  system: AppSystem
  name: string
  /** The show's files, by their place in it. */
  show: Record<string, Bytes>
  /** The player's zips. */
  parts: Bytes[]
  /** The programs in them. */
  run: string[]
  /** A Mac app's. */
  icon: Bytes
}

/** `name` as every system takes a file's name. */
export function fileName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const safe = [...name.replace(/[\x00-\x1f\x7f-\x9f/\\:*?"<>|]/g, '-')].slice(0, 80).join('').replace(/^[ .]+|[ .]+$/g, '')
  return safe || 'LATCH show'
}

/** Windows opens a console beside a program that says it's one, as the player does: this says it's a windowed one. */
export function noConsole(program: Bytes): Bytes {
  const view = new DataView(program.buffer, program.byteOffset, program.byteLength)
  const at = program.length > 0x40 ? view.getUint32(0x3c, true) : 0
  if (!at || at + 96 > program.length || view.getUint32(at) !== 0x50450000) throw new Error("the player isn't a Windows program")
  const made = program.slice()
  made[at + 24 + 68] = 2
  return made
}

/**
 * A show for a Mac's signed player: after the eight letters of the app's `PkgInfo`, which its signature leaves
 * out, so the app is still whole with it in (`native/crates/latch-cli/src/packed.rs`).
 */
const PACKED_SHOW = 'Contents/PkgInfo'
function packShow(show: AppOrder['show']): Bytes {
  const zip = zipSync(show, { level: 0 })
  const made = new Uint8Array(8 + zip.length)
  made.set(new TextEncoder().encode('APPL????'))
  made.set(zip, 8)
  return made
}

/** Packed already: the zip stores it as it is. */
const PACKED = /\.(png|jpe?g|webp|gif|mp4|webm|mov|m4a|mp3|ogg|zip|glb|vrm)$/i
const CHUNK = 1 << 20

function zipped(files: ReadonlyMap<string, Bytes>, runs: (path: string) => boolean): Blob {
  const out: BlobPart[] = []
  const zip = new Zip((error, chunk) => {
    if (error) throw error
    out.push(chunk as Bytes)
  })
  for (const [path, bytes] of files) {
    const entry = PACKED.test(path) ? new ZipPassThrough(path) : new ZipDeflate(path, { level: 6 })
    // Unix: a file, which may be run or not.
    entry.os = 3
    entry.attrs = ((0o100000 | (runs(path) ? 0o755 : 0o644)) << 16) >>> 0
    zip.add(entry)
    for (let at = 0; at < bytes.length || at === 0; at += CHUNK) entry.push(bytes.subarray(at, at + CHUNK), at + CHUNK >= bytes.length)
  }
  zip.end()
  return new Blob(out, { type: 'application/zip' })
}

export async function makeApp({ system, name: called, show, parts, run, icon }: AppOrder): Promise<Blob> {
  const player = new Map(parts.flatMap((part) => Object.entries(unzipSync(part)) as [string, Bytes][]))
  if (player.has(PACKED_SHOW)) {
    const app = `${fileName(called)}.app/`
    player.set(PACKED_SHOW, packShow(show))
    return zipped(new Map([...player].map(([path, bytes]) => [app + path, bytes])), (path) => run.some((r) => path === app + r))
  }
  const windows = system === 'win'
  const theProgram = windows ? 'latch.exe' : 'latch'
  const program = player.get(theProgram)
  if (!program) throw new Error('the player has no program in it')
  player.delete(theProgram)
  const name = fileName(called)
  const beside = new Map([...player, ...Object.entries(show).map(([path, bytes]) => [`show/${path}`, bytes] as const)])

  if (!system.startsWith('mac')) {
    const at = windows ? `${name}.exe` : name
    const files = new Map([[at, windows ? noConsole(program) : program], ...beside])
    return zipped(new Map([...files].map(([path, bytes]) => [`${name}/${path}`, bytes])), (path) => path === `${name}/${at}` || run.some((r) => path === `${name}/${r}`))
  }

  // A release before 1.22 has only the bare player: the app is made around it, signed for no one.
  const id = `design.latch.show.${[...name.toLowerCase()].map((c) => (/[a-z0-9]/.test(c) ? c : '-')).join('')}`
  const plist = new TextEncoder().encode(INFO_PLIST.replaceAll('@ID@', id).replaceAll('@NAME@', () => xml(name)))
  const resources = new Map([['Resources/icon.icns', icon], ...[...beside].map(([path, bytes]) => [`Resources/${path}`, bytes] as const)])
  const seal = await sealResources(resources)
  const contents = new Map([
    ['Info.plist', plist],
    ['MacOS/latch', await signProgram(program, id, plist, seal)],
    ...resources,
    ['_CodeSignature/CodeResources', seal],
  ])
  const root = `${name}.app/Contents/`
  return zipped(new Map([...contents].map(([path, bytes]) => [root + path, bytes])), (path) => path === `${root}MacOS/latch` || run.some((r) => path === `${root}Resources/${r}`))
}
