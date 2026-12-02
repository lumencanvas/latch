/**
 * The Store node's values (node parity plan, 4.4): kept in IndexedDB (the `store` table) so they
 * survive reloads, per flow or shared by all flows. Reads are synchronous from a cache filled on
 * first use; writes update the cache at once (every Store node with that key sees it next frame)
 * and reach the database shortly after, the latest value winning, so a value changing every frame
 * doesn't write every frame.
 *
 * A Store node doesn't know its flow, so the flows store is looked up lazily (services may; node
 * files can't import stores).
 */
import { db } from '@/services/database'
import { defineLifecycle } from '@/engine/nodeState'
import { flowOfNode } from '@/services/flowOfNode'

export type StoreScope = 'flow' | 'all'

interface Entry {
  value: unknown
  exists: boolean
  loaded: boolean
  /** Bumped on every change, so nodes can fire Changed. */
  version: number
}

const cache = new Map<string, Entry>()
/** Keys kept in memory; the least recently used beyond this are dropped (a Name wired to a counter
 *  would otherwise grow the cache forever). Pending writes are never dropped. */
export const MAX_CACHED_KEYS = 500
const pending = new Map<string, { scope: string; key: string; value: unknown; remove: boolean }>()
let flushTimer: ReturnType<typeof setTimeout> | null = null
/** Writes reach the database this long after the last change. */
export const WRITE_DELAY_MS = 200

// ── Which flow a node is in ──────────────────────────────────────────────────

/** The scope id for a node: '*' for all flows, else its flow's id (null until the flows store is reachable). */
export function scopeFor(nodeId: string, scope: StoreScope): string | null {
  return scope === 'all' ? '*' : flowOfNode(nodeId)
}

// ── Values ───────────────────────────────────────────────────────────────────

/** A separator no flow id or name contains (`:` could: flow "a" + key "b:c" = flow "a:b" + key "c"). */
const idOf = (scope: string, key: string) => `${scope}\u001f${key}`

/**
 * Can this value be kept? Text, numbers, true/false, null, plain lists and objects of those (not
 * too deep), byte arrays and Blobs. Not textures, functions or audio nodes.
 */
export function storable(v: unknown, depth = 0): boolean {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true
  if (typeof v === 'number') return true
  if (depth > 32) return false
  if (typeof Blob !== 'undefined' && v instanceof Blob) return true
  if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return true
  if (Array.isArray(v)) return v.every((x) => storable(x, depth + 1))
  if (typeof v === 'object') {
    const proto = Object.getPrototypeOf(v)
    if (proto !== Object.prototype && proto !== null) return false
    return Object.values(v as Record<string, unknown>).every((x) => storable(x, depth + 1))
  }
  return false
}

function entry(scope: string, key: string): Entry {
  const id = idOf(scope, key)
  let e = cache.get(id)
  if (e) {
    cache.delete(id) // most recently used goes last
    cache.set(id, e)
    return e
  }
  e = { value: undefined, exists: false, loaded: false, version: 0 }
  cache.set(id, e)
  void load(id, e)
  if (cache.size > MAX_CACHED_KEYS) {
    for (const old of cache.keys()) {
      if (cache.size <= MAX_CACHED_KEYS) break
      if (!pending.has(old)) cache.delete(old)
    }
  }
  return e
}

async function load(id: string, e: Entry): Promise<void> {
  try {
    const row = await db.store.get(id)
    // A write made while loading wins over what was on disk.
    if (!e.loaded && !pending.has(id)) {
      e.value = row?.value
      e.exists = !!row
      if (row) e.version++
    }
  } catch {
    /* no database (private mode): values last for the session */
  } finally {
    e.loaded = true
  }
}

/** The kept value for a key (undefined while it loads or when there is none). */
export function readStored(scope: string, key: string): Readonly<Entry> {
  return entry(scope, key)
}

/** Keep `value` under `key`. Returns an error message when it can't be kept. */
export function writeStored(scope: string, key: string, value: unknown): string | null {
  if (!storable(value)) return "can't store this kind of value (only text, numbers, lists, objects, bytes)"
  const e = entry(scope, key)
  e.value = value
  e.exists = true
  e.loaded = true
  e.version++
  queue(scope, key, value, false)
  return null
}

/** Forget the value under `key`. */
export function clearStored(scope: string, key: string): void {
  const e = entry(scope, key)
  e.value = undefined
  e.exists = false
  e.loaded = true
  e.version++
  queue(scope, key, undefined, true)
}

/** Read the key from the database again (another window or tab may have changed it). */
export function reloadStored(scope: string, key: string): void {
  const id = idOf(scope, key)
  const e = cache.get(id)
  if (!e || pending.has(id)) return
  e.loaded = false
  void load(id, e)
}

function queue(scope: string, key: string, value: unknown, remove: boolean): void {
  pending.set(idOf(scope, key), { scope, key, value, remove })
  // At most WRITE_DELAY_MS after the first unsaved change, however often values keep changing (a
  // timer restarted on every change would never fire for a value that changes every frame).
  flushTimer ??= setTimeout(() => void flushStore(), WRITE_DELAY_MS)
}

/** The flushes still writing (a flow's values are forgotten only after they land). */
const inFlight = new Set<Promise<void>>()

/** Write every pending change now. */
export async function flushStore(): Promise<void> {
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = null
  const writes = [...pending.entries()]
  pending.clear()
  const run = (async () => {
    for (const [id, w] of writes) {
      try {
        if (w.remove) await db.store.delete(id)
        else await db.store.put({ id, scope: w.scope, key: w.key, value: w.value, updatedAt: new Date() })
      } catch (e) {
        console.warn('[store] could not save', w.key, e)
      }
    }
  })()
  inFlight.add(run)
  try {
    await run
  } finally {
    inFlight.delete(run)
  }
}

/**
 * A deleted flow's values (Store nodes set to This flow) go with it: from memory, from the writes
 * still waiting, and from the database. Call it once the flow is out of the flows store: its nodes
 * then have no flow, so a frame still running can't write under its id again. Otherwise they outlived it and came back for a flow imported
 * later with the same id (roadmap R7). Values shared by all flows stay.
 */
export async function forgetFlowValues(flowId: string): Promise<void> {
  if (!flowId || flowId === '*') return
  const prefix = idOf(flowId, '')
  for (const id of [...pending.keys()]) if (id.startsWith(prefix)) pending.delete(id)
  for (const id of [...cache.keys()]) if (id.startsWith(prefix)) cache.delete(id)
  while (inFlight.size) await Promise.all([...inFlight])
  try {
    await db.store.where('scope').equals(flowId).delete()
  } catch {
    /* no database (private mode): nothing was kept */
  }
}

// Unsaved changes are written on Stop, and when the page is hidden or closed.
defineLifecycle({ label: 'store-flush', disposeAll: () => { if (pending.size) void flushStore() } })
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { if (pending.size) void flushStore() })
  document.addEventListener('visibilitychange', () => { if (document.hidden && pending.size) void flushStore() })
}

/** Test seam. */
export function __resetStoreForTest(): void {
  cache.clear()
  pending.clear()
  inFlight.clear()
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = null
}
