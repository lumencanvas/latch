import { unzipSync } from 'fflate'

/**
 * A Live2D model's files: its `.model3.json` and everything it names (the .moc3, textures, motions,
 * expressions, physics, pose), read relative to it. They come from a URL (a model on the web, the
 * other files beside it) or from a .zip of the model's folder in the library.
 */
export interface ModelFiles {
  /** The model's name: its `.model3.json` without the extension. */
  name: string
  /** The `.model3.json` itself. */
  settings: ArrayBuffer
  /** A file the settings name, by its path relative to the `.model3.json`. */
  read(path: string): Promise<ArrayBuffer>
}

export const MAX_ZIP_FILES = 2000
export const MAX_ZIP_BYTES = 512 * 1024 * 1024

const SETTINGS = /\.model3\.json$/i

function modelName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1).replace(SETTINGS, '')
}

/** `dir` + a relative path, with `.` and `..` resolved; null when it climbs out of the root. */
export function joinPath(dir: string, rel: string): string | null {
  const parts = dir ? dir.split('/') : []
  for (const seg of rel.replace(/\\/g, '/').split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') {
      if (!parts.length) return null
      parts.pop()
    } else parts.push(seg)
  }
  return parts.join('/')
}

const copy = (u: Uint8Array): ArrayBuffer => u.slice().buffer

/** A zip of a model's folder: the shallowest `.model3.json` in it, its files read from the zip. */
export function filesFromZip(bytes: ArrayBuffer | Uint8Array): ModelFiles {
  let entries: Record<string, Uint8Array>
  try {
    let count = 0
    let total = 0
    entries = unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), {
      filter: (f) => {
        if (f.name.endsWith('/') || f.name.startsWith('__MACOSX/')) return false
        if (++count > MAX_ZIP_FILES) throw new Error(`it has more than ${MAX_ZIP_FILES} files`)
        total += f.originalSize
        if (total > MAX_ZIP_BYTES)
          throw new Error(`it unpacks to more than ${MAX_ZIP_BYTES / 1024 / 1024} MB`)
        return true
      },
    })
  } catch (e) {
    throw new Error(`couldn't open the zip (${e instanceof Error ? e.message : String(e)})`, {
      cause: e,
    })
  }
  const names = Object.keys(entries)
  const settingsPath = names
    .filter((n) => SETTINGS.test(n))
    .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))[0]
  if (!settingsPath)
    throw new Error('the zip has no .model3.json (zip the folder Cubism exported for the web)')
  const dir = settingsPath.includes('/') ? settingsPath.slice(0, settingsPath.lastIndexOf('/')) : ''
  return { name: modelName(settingsPath), settings: copy(entries[settingsPath]), read: readerOf(entries, dir) }
}

/** Reads the unpacked files of a zip by their paths from `dir`, the `.model3.json`'s folder in it. */
export function readerOf(entries: Record<string, Uint8Array>, dir: string): ModelFiles['read'] {
  // Names in a zip are case-sensitive; a model made on Windows may name its files in another case.
  const lower = new Map(Object.keys(entries).map((n) => [n.toLowerCase(), n]))
  return async (rel) => {
    const path = joinPath(dir, rel)
    const found =
      path === null ? undefined : (entries[path] ?? entries[lower.get(path.toLowerCase()) ?? ''])
    if (!found) throw new Error(`"${rel}" isn't in the zip`)
    return copy(found)
  }
}

/** Reads a model's files on the web, relative to the URL of its `.model3.json`. */
export function readerBeside(url: string, fetchFn: Fetch = (u) => fetch(u)): ModelFiles['read'] {
  return (rel) =>
    fetchBytes(
      new URL(rel, new URL(url, globalThis.location?.href ?? 'https://x.invalid/')).href,
      fetchFn
    )
}

type Fetch = (url: string) => Promise<Response>

async function fetchBytes(url: string, fetchFn: Fetch): Promise<ArrayBuffer> {
  const res = await fetchFn(url)
  if (!res.ok) throw new Error(`${url} answered ${res.status}`)
  return res.arrayBuffer()
}

/** A model on the web: the URL of its `.model3.json`, the other files beside it. */
export async function filesFromUrl(
  url: string,
  fetchFn: Fetch = (u) => fetch(u)
): Promise<ModelFiles> {
  const settings = await fetchBytes(url, fetchFn)
  let path = url
  try {
    path = new URL(url, 'https://x.invalid/').pathname
  } catch {
    /* keep the URL */
  }
  return { name: modelName(decodeURIComponent(path)), settings, read: readerBeside(url, fetchFn) }
}

/** Whether bytes are a zip (its local file header). */
export function isZip(bytes: ArrayBuffer): boolean {
  const b = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength))
  return b.length === 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04
}
