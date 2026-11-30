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
import { resourceAlive, resourceKey, resourceKeyAsync } from '@/services/flowOfNode'

type Fsa = typeof import('browser-fs-access')
let fsa: Promise<Fsa> | null = null
const lib = () => (fsa ??= import('browser-fs-access'))

/**
 * Start loading the library ahead of the first click: a picker needs the click's user activation,
 * which can run out while a slow import is still arriving. The nodes call this every frame.
 */
export function preloadFileAccess(): void {
  void lib().catch(() => { fsa = null })
}

/** Where in-place saving exists (Chrome, Edge, the desktop app); elsewhere Save downloads. */
export const canSaveInPlace = () => typeof window !== 'undefined' && 'showSaveFilePicker' in window

/** A node's key (flow + node; see flowOfNode.ts), for the pickers. */
async function keyOf(nodeId: string): Promise<string> {
  const key = await resourceKeyAsync(nodeId)
  if (!key) throw new Error("this node isn't in a flow")
  return key
}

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
/** The latest open/reload per node: an earlier one that finishes later is thrown away. */
const requests = new Map<string, number>()
let version = 0
let requestSeq = 0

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

/** Keep `f` for the node if `request` is still its latest (else free it: superseded, or the node went). */
function keep(key: string, request: number, f: OpenedFile): void {
  if (requests.get(key) !== request) {
    URL.revokeObjectURL(f.url)
    return
  }
  const old = opened.get(key)
  if (old?.url) URL.revokeObjectURL(old.url)
  opened.set(key, f)
}

/** Ask for a file (call inside a click) and read it. Null when the person cancels. */
export async function openFile(nodeId: string, accept: string): Promise<OpenedFile | null> {
  const key = await keyOf(nodeId)
  const request = ++requestSeq
  requests.set(key, request)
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
  keep(key, request, f)
  return opened.get(key) === f ? f : null
}

/** Read the open file again (it may have changed on disk). Needs a handle: Chrome, Edge, desktop. */
export async function reloadFile(nodeId: string): Promise<void> {
  const key = resourceKey(nodeId)
  const cur = key ? opened.get(key) : undefined
  if (!key || !cur) return
  if (!cur.handle) {
    cur.error = "this browser can't read a file again: open it once more"
    return
  }
  const request = ++requestSeq
  requests.set(key, request)
  try {
    keep(key, request, await read(await cur.handle.getFile(), cur.handle))
  } catch (e) {
    cur.error = `couldn't read it again: ${(e as Error)?.message ?? e}`
  }
}

export function openedFile(nodeId: string): OpenedFile | undefined {
  const key = resourceKey(nodeId)
  return key ? opened.get(key) : undefined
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
/** Each Save File's latest Data, file name and format: kept across Stop for Choose file… and read
 *  at the moment a write happens (not when it was asked for). */
const latest = new Map<string, { data: unknown; fileName: string; format: SaveFormat }>()

export function rememberSave(nodeId: string, data: unknown, fileName: string, format: SaveFormat): void {
  const key = resourceKey(nodeId)
  if (key && data !== undefined) latest.set(key, { data, fileName, format })
  else if (key && latest.has(key)) latest.set(key, { ...latest.get(key)!, fileName, format })
}

export function latestSave(nodeId: string): { data: unknown; fileName: string; format: SaveFormat } | undefined {
  const key = resourceKey(nodeId)
  return key ? latest.get(key) : undefined
}

/** Ask where to save (call inside a click) and write `blob` there. Null when cancelled. */
export async function chooseAndSave(nodeId: string, blob: Blob, fileName: string): Promise<SaveTarget | null> {
  const key = await keyOf(nodeId)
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
  targets.set(key, t)
  return t
}

/**
 * Pick where to save without writing anything yet (Choose file… before any Data): the file keeps
 * what it had until the first Save. Needs saving in place; null when cancelled or unsupported.
 */
export async function chooseTarget(nodeId: string, fileName: string): Promise<SaveTarget | null> {
  const key = await keyOf(nodeId)
  const pick = (window as unknown as { showSaveFilePicker?: (o: { suggestedName: string }) => Promise<FileSystemFileHandle> }).showSaveFilePicker
  if (!pick) return null
  let handle: FileSystemFileHandle
  try {
    handle = await pick({ suggestedName: fileName })
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') return null
    throw e
  }
  const t = { handle, name: handle.name }
  targets.set(key, t)
  return t
}

/**
 * Write `blob` to the file this node picked. With none picked: where saving in place exists it
 * asks for Choose file… (a download per Save would pop a save dialog each time on the desktop);
 * elsewhere it downloads. Resolves with the name written.
 */
export async function saveTo(nodeId: string, blob: Blob, fileName: string): Promise<string> {
  const key = resourceKey(nodeId)
  const t = key ? targets.get(key) : undefined
  if (t?.handle) {
    const { fileSave } = await lib()
    await fileSave(blob, { fileName: t.name }, t.handle, true)
    return t.name
  }
  if (canSaveInPlace()) throw new Error('press Choose file… first (this browser saves in place)')
  saveFile(blob, fileName) // a download: works from a trigger, no click needed
  return fileName
}

export function saveTarget(nodeId: string): SaveTarget | undefined {
  const key = resourceKey(nodeId)
  return key ? targets.get(key) : undefined
}

// Kept until the node is gone from every flow (not just from the graph that is playing: switching
// flows mustn't forget a file picked in another one).
defineLifecycle({
  label: 'file-access',
  gc: () => {
    for (const [key, f] of [...opened]) {
      if (resourceAlive(key)) continue
      if (f.url) URL.revokeObjectURL(f.url)
      opened.delete(key)
      requests.delete(key)
    }
    for (const key of [...requests.keys()]) if (!resourceAlive(key)) requests.delete(key)
    for (const key of [...targets.keys()]) if (!resourceAlive(key)) targets.delete(key)
    for (const key of [...latest.keys()]) if (!resourceAlive(key)) latest.delete(key)
  },
})

/** Test seam. */
export function __resetFileAccessForTest(): void {
  for (const f of opened.values()) if (f.url) URL.revokeObjectURL(f.url)
  opened.clear()
  targets.clear()
  requests.clear()
  latest.clear()
}
