/**
 * Long-term memory for Character Chat: what was said in earlier conversations, kept in this browser
 * per character node and brought back into later ones. Built on `@hackbuild/memory` (keyword and
 * vector recall fused in a wasm core, one IndexedDB database per memory).
 *
 * A memory is named by its flow's id and its node's, like Store's "This flow" values, and deleting
 * the flow deletes its memories (usePersistence). Every operation on one memory runs in turn, so a
 * close, a Forget or a reopen never lands in the middle of a write.
 *
 * Recall is by meaning only while Text Embed's default model is loaded in the AI Model Manager (it
 * is never downloaded from here, like every model in LATCH); otherwise it is by words.
 */
import type { Core, Embedder, Memory, MemorySink } from '@hackbuild/memory'
import { aiInference } from './AIInference'

type MemoryLib = typeof import('@hackbuild/memory')

let loadingLib: Promise<{ lib: MemoryLib; core: Core }> | null = null

/** The library and its wasm core (inlined, so it loads the same on the web, the desktop app and in tests). */
function memoryLib(): Promise<{ lib: MemoryLib; core: Core }> {
  if (!loadingLib) {
    const p = Promise.all([import('@hackbuild/memory'), import('@hackbuild/memory/inline')]).then(async ([lib, inline]) => ({
      lib,
      core: await lib.loadCore({ base64: inline.MEMORY_WASM_BASE64 }),
    }))
    loadingLib = p
    p.catch(() => {
      if (loadingLib === p) loadingLib = null
    })
  }
  return loadingLib
}

/** The model recall by meaning uses: Text Embed's default, so one load serves both. */
export const MEMORY_MODEL = 'Xenova/all-MiniLM-L6-v2'
/** Memories one character keeps; past it, the one used longest ago goes. */
export const MAX_MEMORIES = 2000
/** What the package names a memory's database: this plus the memory's name. */
const DB_PREFIX = 'hackbuild-memory:'

/** A character's memory name: per flow, node and card. Flow ids have no ':', so a flow's memories share a prefix. */
export function memoryName(flowId: string, nodeId?: string, character?: string): string {
  return nodeId === undefined ? `latch:${flowId}:` : `latch:${flowId}:${nodeId}:${character ?? ''}`
}

/** Whether recall can be by meaning now: the model is loaded, never fetched from here. */
export function meaningReady(): boolean {
  return aiInference.isModelLoaded('feature-extraction', MEMORY_MODEL)
}

/** MiniLM through LATCH's AI worker (mean pooled, normalized), one text at a time. */
function workerEmbedder(): Embedder {
  return {
    id: `latch:${MEMORY_MODEL}:mean:n`,
    dim: 384,
    async embed(texts: string[]) {
      const out: Float32Array[] = []
      for (const t of texts) out.push(Float32Array.from(await aiInference.extractFeatures(t, MEMORY_MODEL)))
      return out
    },
  }
}

/** One open memory. Its operations run in turn on `queue`. */
export interface MemoryHandle {
  readonly name: string
  readonly meaning: boolean
  ready: Promise<Memory | null>
  queue: Promise<unknown>
  closed: boolean
}

/** Per name, the last close or forget: an open waits for it. */
const settling = new Map<string, Promise<unknown>>()

/** Test seam: sinks to keep memories in instead of IndexedDB, per name. */
let testSinks: Map<string, MemorySink> | null = null

/** Opens the memory `name`; recall by meaning when `meaning` (the model is loaded). */
export function openMemory(name: string, meaning: boolean): MemoryHandle {
  const before = settling.get(name) ?? Promise.resolve()
  const ready = before
    .catch(() => {})
    .then(async () => {
      const { lib, core } = await memoryLib()
      let sink = testSinks?.get(name)
      if (testSinks && !sink) testSinks.set(name, (sink = lib.memorySink()))
      return lib.open(name, { core, embed: meaning ? workerEmbedder() : null, ...(sink ? { sink } : {}) })
    })
    .catch(() => null)
  return { name, meaning, ready, queue: ready, closed: false }
}

/**
 * Runs `fn` on the memory once what came before it is done; undefined when the memory couldn't open,
 * or was closed before this was asked for (what was asked for before the close still runs).
 */
function run<T>(h: MemoryHandle, fn: (m: Memory) => Promise<T> | T): Promise<T | undefined> {
  if (h.closed) return Promise.resolve(undefined)
  const p = h.queue.catch(() => {}).then(async () => {
    const m = await h.ready
    return m ? fn(m) : undefined
  })
  h.queue = p
  return p.catch(() => undefined)
}

export interface Recalled {
  /** Up to three earlier notes, none from the conversation in view. */
  lines: string[]
  /** The message as sent: the notes under it, one `[memory]` line each. */
  sent: string
  /** What the system prompt says about those lines (the same every turn, so a cached prompt stays reusable). */
  note: string
}

/** What the character remembers for `message`. */
export async function recallFor(h: MemoryHandle, message: string, o: { previous?: string; inView: string[] }): Promise<Recalled> {
  const { lib } = await memoryLib()
  const lines =
    (await run(h, async (m) => {
      const r = await m.recall(message, { k: 6, ...(o.previous ? { previous: o.previous } : {}), skipSaid: o.inView })
      return lib.select(r.hits.map((x) => ({ text: x.item.text, ...(x.item.section ? { section: x.item.section } : {}) })))
    })) ?? []
  return { lines, sent: lib.withRecall(message, lines), note: lib.RECALL_NOTE }
}

/** Keeps one exchange (nothing when the person said under three words); past `max`, the one used longest ago goes. */
export function keepExchange(h: MemoryHandle, said: string, reply: string, max = MAX_MEMORIES): Promise<unknown> {
  return run(h, async (m) => {
    await m.addExchange(said, reply)
    if (m.size > max) {
      const old = m.all().sort((a, b) => a.lastUsed - b.lastUsed || a.id - b.id).slice(0, m.size - max)
      await m.remove(old.map((i) => i.id))
    }
  })
}

/** How many memories it holds (0 when it couldn't open). */
export async function memoryCount(h: MemoryHandle): Promise<number> {
  return (await run(h, (m) => m.size)) ?? 0
}

/** Closes it once its last operation is done. */
export function closeMemory(h: MemoryHandle): void {
  if (h.closed) return
  const done = run(h, (m) => m.close())
  h.closed = true
  settling.set(h.name, done)
}

function deleteDb(name: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const r = indexedDB.deleteDatabase(name)
      // Blocked: another tab still has it open; it goes when that tab closes it.
      r.onsuccess = r.onerror = r.onblocked = () => resolve()
    } catch {
      resolve()
    }
  })
}

/** Deletes the memory `name` (closing `open`, its handle, first). An open after this starts empty. */
export function forgetMemory(name: string, open?: MemoryHandle | null): Promise<void> {
  if (open && !open.closed) closeMemory(open)
  const before = settling.get(name) ?? Promise.resolve()
  const done = before.catch(() => {}).then(async () => {
    testSinks?.delete(name)
    if (typeof indexedDB !== 'undefined') await deleteDb(DB_PREFIX + name)
  })
  settling.set(name, done)
  return done
}

/** Deletes every character memory of a deleted flow. Open ones close when their nodes go. */
export async function forgetFlowMemories(flowId: string): Promise<void> {
  if (!flowId) return
  const prefix = memoryName(flowId)
  if (testSinks) for (const name of [...testSinks.keys()]) if (name.startsWith(prefix)) await forgetMemory(name)
  if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') return
  try {
    const dbs = await indexedDB.databases()
    const names = dbs.map((d) => d.name ?? '').filter((n) => n.startsWith(DB_PREFIX + prefix))
    await Promise.all(names.map((n) => forgetMemory(n.slice(DB_PREFIX.length))))
  } catch {
    /* no database list (private mode): nothing was kept */
  }
}

/** Test seam: keep memories in plain sinks (they outlive close, like IndexedDB); null goes back to IndexedDB. */
export function __useTestSinks(on: boolean): void {
  testSinks = on ? new Map() : null
  settling.clear()
}
