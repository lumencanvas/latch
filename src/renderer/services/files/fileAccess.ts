/**
 * Opening and saving files (node parity plan, 4.3) through browser-fs-access, loaded lazily: the
 * File System Access API where there is one (Chrome, Edge, the desktop app), an <input type=file>
 * and a download elsewhere. Only files the person picks are ever touched; writing back in place
 * reuses the handle they picked, for this session.
 *
 * What a node picked is kept here, keyed by node, until the node is deleted (not on Stop, so a
 * file stays open across Play/Stop); a flow saves no files or handles.
 */
import { defineLifecycle } from '@/engine/nodeState'
import { saveFile } from '@/services/capture/recorder'

type Fsa = typeof import('browser-fs-access')
let fsa: Promise<Fsa> | null = null
const lib = () => (fsa ??= import('browser-fs-access'))

/** ".csv, json txt" → [".csv", ".json", ".txt"]; empty means any file. */
export function parseExtensions(accept: string): string[] {
  return accept
    .split(/[\s,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .map((e) => (e.startsWith('.') ? e : `.${e}`))
}

// ── Open ─────────────────────────────────────────────────────────────────────

/** The largest file read as text or bytes (any size still gets a URL). */
export const MAX_TEXT_BYTES = 16 * 1024 * 1024
export const MAX_BYTES = 64 * 1024 * 1024

export interface OpenedFile {
  name: string
  size: number
  type: string
  text: string
  json: unknown
  bytes: Uint8Array | null
  /** A blob: URL for players and image loaders; revoked when replaced or the node goes. */
  url: string
  /** Bumped on every (re)load, so the node can fire Loaded once. */
  version: number
  handle: FileSystemFileHandle | null
  error: string | null
}

const opened = new Map<string, OpenedFile>()
let version = 0

async function read(file: File, handle: FileSystemFileHandle | null): Promise<OpenedFile> {
  const text = file.size <= MAX_TEXT_BYTES ? await file.text() : ''
  let json: unknown = null
  if (text && /^\s*[[{"\d-]|^\s*(true|false|null)\s*$/.test(text)) {
    try {
      json = JSON.parse(text)
    } catch {
      json = null
    }
  }
  const bytes = file.size <= MAX_BYTES ? new Uint8Array(await file.arrayBuffer()) : null
  return { name: file.name, size: file.size, type: file.type, text, json, bytes, url: URL.createObjectURL(file), version: ++version, handle, error: null }
}

function keep(nodeId: string, f: OpenedFile): void {
  const old = opened.get(nodeId)
  if (old?.url) URL.revokeObjectURL(old.url)
  opened.set(nodeId, f)
}

/** Ask for a file (call inside a click) and read it. Null when the person cancels. */
export async function openFile(nodeId: string, accept: string): Promise<OpenedFile | null> {
  const { fileOpen } = await lib()
  const extensions = parseExtensions(accept)
  let file: File & { handle?: FileSystemFileHandle }
  try {
    file = await fileOpen(extensions.length ? { extensions, description: extensions.join(' ') } : {})
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') return null
    throw e
  }
  const f = await read(file, file.handle ?? null)
  keep(nodeId, f)
  return f
}

/** Read the open file again (it may have changed on disk). Needs a handle: Chrome, Edge, desktop. */
export async function reloadFile(nodeId: string): Promise<void> {
  const cur = opened.get(nodeId)
  if (!cur) return
  if (!cur.handle) {
    cur.error = "this browser can't read a file again: open it once more"
    return
  }
  try {
    keep(nodeId, await read(await cur.handle.getFile(), cur.handle))
  } catch (e) {
    cur.error = `couldn't read it again: ${(e as Error)?.message ?? e}`
  }
}

export function openedFile(nodeId: string): OpenedFile | undefined {
  return opened.get(nodeId)
}

// ── Save ─────────────────────────────────────────────────────────────────────

export type SaveFormat = 'auto' | 'text' | 'json'

/** What `data` is written as: bytes and blobs as they are, text as text, anything else as JSON. */
export function toBlob(data: unknown, format: SaveFormat): Blob {
  if (format === 'json') return new Blob([JSON.stringify(data ?? null, null, 2)], { type: 'application/json' })
  if (data instanceof Blob) return data
  if (format === 'auto' && (data instanceof ArrayBuffer || ArrayBuffer.isView(data))) {
    const view = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    return new Blob([view.slice()], { type: 'application/octet-stream' })
  }
  if (typeof data === 'string') return new Blob([data], { type: 'text/plain' })
  if (format === 'text') return new Blob([data === undefined || data === null ? '' : typeof data === 'object' ? JSON.stringify(data, null, 2) : String(data)], { type: 'text/plain' })
  return new Blob([JSON.stringify(data ?? null, null, 2)], { type: 'application/json' })
}

interface SaveTarget {
  handle: FileSystemFileHandle | null
  name: string
}
const targets = new Map<string, SaveTarget>()

/** Ask where to save (call inside a click) and write `blob` there. Null when cancelled. */
export async function chooseAndSave(nodeId: string, blob: Blob, fileName: string): Promise<SaveTarget | null> {
  const { fileSave } = await lib()
  const ext = fileName.includes('.') ? fileName.slice(fileName.lastIndexOf('.')) : ''
  let handle: FileSystemFileHandle | null
  try {
    handle = await fileSave(blob, { fileName, extensions: ext ? [ext] : undefined })
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') return null
    throw e
  }
  const t = { handle, name: handle?.name ?? fileName }
  targets.set(nodeId, t)
  return t
}

/**
 * Write `blob` to the file this node picked; with none picked (or no File System Access), it
 * downloads instead. Resolves with the name written.
 */
export async function saveTo(nodeId: string, blob: Blob, fileName: string): Promise<string> {
  const t = targets.get(nodeId)
  if (t?.handle) {
    const { fileSave } = await lib()
    await fileSave(blob, { fileName: t.name }, t.handle, true)
    return t.name
  }
  saveFile(blob, fileName) // a download: works from a trigger, no click needed
  return fileName
}

export function saveTarget(nodeId: string): SaveTarget | undefined {
  return targets.get(nodeId)
}

defineLifecycle({
  label: 'file-access',
  gc: (valid) => {
    for (const [id, f] of [...opened]) {
      if (valid.has(id)) continue
      if (f.url) URL.revokeObjectURL(f.url)
      opened.delete(id)
    }
    for (const id of [...targets.keys()]) if (!valid.has(id)) targets.delete(id)
  },
})

/** Test seam. */
export function __resetFileAccessForTest(): void {
  for (const f of opened.values()) if (f.url) URL.revokeObjectURL(f.url)
  opened.clear()
  targets.clear()
}
