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

export type StoreScope = 'flow' | 'all'

interface Entry {
  value: unknown
  exists: boolean
  loaded: boolean
  /** Bumped on every change, so nodes can fire Changed. */
  version: number
}

const cache = new Map<string, Entry>()
const pending = new Map<string, { scope: string; key: string; value: unknown; remove: boolean }>()
let flushTimer: ReturnType<typeof setTimeout> | null = null
/** Writes reach the database this long after the last change. */
export const WRITE_DELAY_MS = 200

// ── Which flow a node is in ──────────────────────────────────────────────────

type FlowsLike = { flows: Array<{ id: string; nodes: Array<{ id: string }> }> }
let flowsStore: FlowsLike | null = null
let flowsLoading = false
const flowOf = new Map<string, string>()

/** The scope id for a node: '*' for all flows, else its flow's id (null until the flows store is reachable). */
export function scopeFor(nodeId: string, scope: StoreScope): string | null {
  if (scope === 'all') return '*'
  const known = flowOf.get(nodeId)
  if (known) return known
  if (!flowsStore) {
    if (!flowsLoading) {
      flowsLoading = true
      void import('@/stores/flows').then((m) => {
        flowsStore = m.useFlowsStore() as unknown as FlowsLike
      }).finally(() => { flowsLoading = false })
    }
    return null
  }
  const flow = flowsStore.flows.find((f) => f.nodes.some((n) => n.id === nodeId))
  if (!flow) return null
  flowOf.set(nodeId, flow.id)
  return flow.id
}

// ── Values ───────────────────────────────────────────────────────────────────

const idOf = (scope: string, key: string) => `${scope}:${key}`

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
  if (!e) {
    e = { value: undefined, exists: false, loaded: false, version: 0 }
    cache.set(id, e)
    void load(id, e)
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
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = setTimeout(() => void flushStore(), WRITE_DELAY_MS)
}

/** Write every pending change now. */
export async function flushStore(): Promise<void> {
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = null
  const writes = [...pending.entries()]
  pending.clear()
  for (const [id, w] of writes) {
    try {
      if (w.remove) await db.store.delete(id)
      else await db.store.put({ id, scope: w.scope, key: w.key, value: w.value, updatedAt: new Date() })
    } catch (e) {
      console.warn('[store] could not save', w.key, e)
    }
  }
}

/** Test seam. */
export function __resetStoreForTest(): void {
  cache.clear()
  pending.clear()
  flowOf.clear()
  flowsStore = null
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = null
}
