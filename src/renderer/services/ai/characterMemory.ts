/**
 * Long-term memory for Character Chat: what was said in earlier conversations, kept in this browser
 * per character node and brought back into later ones. Built on `@hackbuild/memory` (keyword and
 * vector recall fused in a wasm core, one IndexedDB database per memory).
 *
 * A memory is named by the page's storage (the library, or the player's database for the flow it
 * plays, so a shared flow can't reach your memories), its flow's id and its node's, like Store's
 * "This flow" values; deleting the flow deletes its memories (usePersistence). Every operation on
 * one memory runs in turn, so a close, a Forget or a reopen never lands in the middle of a write.
 *
 * One memory is open once per page, however many nodes open it (the instances of a subflow share
 * its node's), and in one tab at a time (a Web Lock): two copies would each number new memories
 * from where they opened, and overwrite each other's.
 *
 * Recall is by meaning only while Text Embed's default model is loaded in the AI Model Manager (it
 * is never downloaded from here, like every model in LATCH); otherwise it is by words.
 */
import type { Core, Embedder, Memory, MemorySink } from '@hackbuild/memory'
import { aiInference } from './AIInference'
import { databaseName, MEMORY_DATABASE_PREFIX } from '@/services/storageScope'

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
/** Notes that go under one message. */
const MAX_RECALLED = 3
/** How long a message waits for what is remembered before it goes without (a first open by meaning embeds every older memory). */
export const RECALL_WAIT_MS = 4000
const DB_PREFIX = MEMORY_DATABASE_PREFIX
const LOCK_PREFIX = 'latch-memory:'

/**
 * A character's memory name: the page's storage, then flow, node and card. Neither has a ':', so a
 * flow's memories share a prefix. '' on the player before it has scoped its storage: no memory.
 */
export function memoryName(flowId: string, nodeId?: string, character?: string): string {
  let scope: string
  try {
    scope = databaseName()
  } catch {
    return ''
  }
  return nodeId === undefined ? `${scope}:${flowId}:` : `${scope}:${flowId}:${nodeId}:${character ?? ''}`
}

/** Whether recall can be by meaning now: the model is loaded, never fetched from here. */
export function meaningReady(): boolean {
  return aiInference.isModelLoaded('feature-extraction', MEMORY_MODEL)
}

/**
 * MiniLM through LATCH's AI worker (mean pooled, normalized), one text at a time. Only while it is
 * loaded: the worker would load (or download) a model that isn't, so a text then fails, and the
 * memory goes on by words.
 */
function workerEmbedder(): Embedder {
  return {
    id: `latch:${MEMORY_MODEL}:mean:n`,
    dim: 384,
    async embed(texts: string[]) {
      const out: Float32Array[] = []
      for (const t of texts) {
        if (!meaningReady()) throw new Error(`${MEMORY_MODEL} isn't loaded`)
        out.push(Float32Array.from(await aiInference.extractFeatures(t, MEMORY_MODEL)))
      }
      return out
    },
  }
}

/** A memory open in this page, shared by every node that opens its name. Its operations run in turn on `queue`. */
interface Shared {
  readonly name: string
  readonly meaning: boolean
  ready: Promise<Memory | null>
  queue: Promise<unknown>
  users: number
  /** Closed or closing: whoever still holds it opens it again. */
  dead: boolean
  /** Another tab has it open: nothing is kept or recalled here. */
  busy: boolean
  /** Lets the other tabs have it, once it's closed. */
  release: () => void
}

/** One node's hold on a memory. */
export interface MemoryHandle {
  readonly name: string
  readonly meaning: boolean
  closed: boolean
  readonly shared: Shared
}

/** The memories open in this page, by name. */
const live = new Map<string, Shared>()
/** Per name, the last close or forget: an open waits for it. */
const settling = new Map<string, Promise<unknown>>()

/** Test seam: sinks to keep memories in instead of IndexedDB, per name. */
let testSinks: Map<string, MemorySink> | null = null

/** Holds `sh` across this browser's tabs until it's released: false when another tab holds it. Without Web Locks, true. */
function holdAcrossTabs(sh: Shared): Promise<boolean> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  if (!locks?.request) return Promise.resolve(true)
  const held = new Promise<void>((r) => (sh.release = r))
  return new Promise<boolean>((resolve) => {
    locks
      .request(LOCK_PREFIX + sh.name, { ifAvailable: true }, (lock) => {
        resolve(lock !== null)
        return lock ? held : undefined
      })
      .catch(() => resolve(false))
  })
}

function share(name: string, meaning: boolean): Shared {
  const before = settling.get(name) ?? Promise.resolve()
  const sh: Shared = { name, meaning, users: 0, dead: false, busy: false, release: () => {}, ready: Promise.resolve(null), queue: Promise.resolve() }
  sh.ready = before
    .catch(() => {})
    .then(async () => {
      // Opened even when closed since: what was asked of it before the close still runs.
      if (!(await holdAcrossTabs(sh))) {
        sh.busy = true
        return null
      }
      const { lib, core } = await memoryLib()
      let sink = testSinks?.get(name)
      if (testSinks && !sink) testSinks.set(name, (sink = lib.memorySink()))
      return lib.open(name, { core, embed: meaning ? workerEmbedder() : null, ...(sink ? { sink } : {}) })
    })
    .catch(() => {
      sh.release()
      return null
    })
  sh.queue = sh.ready
  return sh
}

/** Opens the memory `name` (or joins it, open already); recall by meaning when `meaning` (the model is loaded). */
export function openMemory(name: string, meaning: boolean): MemoryHandle {
  let sh = live.get(name)
  if (sh && sh.meaning !== meaning) {
    retire(sh)
    sh = undefined
  }
  if (!sh) live.set(name, (sh = share(name, meaning)))
  sh.users++
  return { name, meaning, closed: false, shared: sh }
}

/** Whether `h` still reaches its memory: not when it was closed, or the memory was (a Forget, or opened again by meaning). */
export function memoryAlive(h: MemoryHandle): boolean {
  return !h.closed && !h.shared.dead
}

/**
 * The memory `name` for a node that has `open`: the same one while it's still that memory, or it opened
 * again (it was closed under the node by another's Forget, or the embedding model came or went, so
 * recall by meaning follows it). '': none any more. A node asks each frame.
 */
export function holdMemory(open: MemoryHandle | null, name: string): MemoryHandle | null {
  const meaning = Boolean(name) && meaningReady()
  if (open && memoryAlive(open) && open.name === name && open.meaning === meaning) return open
  if (open) closeMemory(open)
  return name ? openMemory(name, meaning) : null
}

/** Whether another tab has the memory, so this one keeps and recalls nothing. */
export function memoryBusy(h: MemoryHandle): boolean {
  return h.shared.busy
}

/** Tries a memory another tab had again: closed for every node holding it (they open it again), and opened anew. */
export function reopenMemory(h: MemoryHandle): MemoryHandle {
  closeMemory(h)
  retire(h.shared)
  return openMemory(h.name, h.meaning)
}

function enqueue<T>(sh: Shared, fn: (m: Memory) => Promise<T> | T): Promise<T | undefined> {
  const p = sh.queue.catch(() => {}).then(async () => {
    const m = await sh.ready
    return m ? fn(m) : undefined
  })
  sh.queue = p
  return p.catch(() => undefined)
}

/**
 * Runs `fn` on the memory once what came before it is done; undefined when the memory couldn't open,
 * or was closed before this was asked for (what was asked for before the close still runs).
 */
function run<T>(h: MemoryHandle, fn: (m: Memory) => Promise<T> | T): Promise<T | undefined> {
  if (!memoryAlive(h)) return Promise.resolve(undefined)
  return enqueue(h.shared, fn)
}

/** Closes the memory for everyone holding it, after what is queued; then other tabs may have it. */
function retire(sh: Shared): void {
  if (sh.dead) return
  sh.dead = true
  if (live.get(sh.name) === sh) live.delete(sh.name)
  settling.set(
    sh.name,
    enqueue(sh, (m) => m.close()).finally(() => sh.release())
  )
}

export interface Recalled {
  /** Up to three earlier notes, none from the conversation in view. */
  lines: string[]
  /** The message as sent: the notes under it, one `[memory]` line each. */
  sent: string
  /** What the system prompt says about those lines (the same every turn, so a cached prompt stays reusable). */
  note: string
}

/** What the character remembers for `message`; nothing, if that takes longer than `wait` ms. */
export async function recallFor(
  h: MemoryHandle,
  message: string,
  o: { previous?: string; inView: string[]; wait?: number }
): Promise<Recalled> {
  const { lib } = await memoryLib()
  let timer: number | undefined
  const late = new Promise<undefined>((r) => (timer = globalThis.setTimeout(r, o.wait ?? RECALL_WAIT_MS) as unknown as number))
  const found = run(h, async (m) => {
    const r = await m.recall(message, { k: 6, ...(o.previous ? { previous: o.previous } : {}), skipSaid: o.inView })
    // The library takes two from a section, and notes here have none: all of them are in one.
    return lib.select(r.hits.map((x) => ({ text: x.item.text })), { k: MAX_RECALLED, perSection: MAX_RECALLED })
  })
  const lines = (await Promise.race([found, late]).finally(() => clearTimeout(timer))) ?? []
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

/** Lets go of it; the memory closes, once its last operation is done, when no node holds it. */
export function closeMemory(h: MemoryHandle): void {
  if (h.closed) return
  h.closed = true
  if (!h.shared.dead && --h.shared.users <= 0) retire(h.shared)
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

/** Deletes the memory `name`, closing it for every node holding it. An open after this starts empty. */
export function forgetMemory(name: string, open?: MemoryHandle | null): Promise<void> {
  if (open) closeMemory(open)
  const sh = live.get(name)
  if (sh) retire(sh)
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
  const prefix = memoryName(flowId)
  // No scope yet (the player before it scoped its storage): an empty one would match every memory.
  if (!flowId || !prefix) return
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
  live.clear()
}
