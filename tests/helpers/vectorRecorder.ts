/**
 * Replay vectors for the native (Rust) port: N0 of docs/agents/plans/RUST_REWORK_PLAN_2026-12.md §4.
 *
 * With `LATCH_VECTORS=<dir>`, tests/setup.ts installs this recorder and every `runNode` /
 * `runFrames` call (tests/helpers/testNode.ts) records its inputs, controls, timing and outputs.
 * Each test file writes `<dir>/<node id>/<test file>.json` when it finishes; `native/` replays them
 * with `cargo test`. Without the variable nothing here runs.
 *
 * Which nodes are recorded: the ids in `native/ported.json` (the nodes that have a Rust executor),
 * or every node with `LATCH_VECTORS_NODES=all`, or a comma-separated list.
 *
 * A case is the run of frames one node id gets between two `resetNodeState()` calls, because node
 * state is keyed by node id and lives until a reset. A case is marked:
 * - `dirty` when another node type used the same node id first in that span (they share the
 *   rising-edge store, so state can leak between them);
 * - `opaque` when a value can't be written as JSON (a Map, a texture, a function).
 * - `{ $bytes: [...] }` for a `Uint8Array`, `{ $f32: [...] }` for a `Float32Array`.
 * The Rust side skips marked cases and counts them.
 *
 * A frame whose executor called `Math.random()` keeps the numbers it got, in order (`random`), and
 * the replay hands the native node the same ones. Clock readings are kept the same way:
 * `Date.now()` in `dateNow`, `performance.now()` in `perfNow`. While the engine's error events
 * (`engine/errorEvents.ts`) hold anything, a frame also keeps them (`errors`), for Catch Errors.
 * While a scripted network is installed (tests/helpers/fakeNet.ts), a frame keeps its traffic
 * (`net`): what happened before it, and what the node did.
 */
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, expect } from 'vitest'
import { currentNodeErrors, errorEventsSince, errorRunStartSeq } from '@/engine/errorEvents'
import type { ErrorSnapshot, NetCall, NetEvent, NetRecord, NodeVectorFile, VectorCase as Case, VectorFrame as Frame } from './vectorFormat'
import { ThreeIds, describeThree, isThree, numbers } from './threeDescribe'
import { copyOf, isFakeCanvas, uploadedAs } from './fakeCanvas'
import { blobBytes } from './fakeBlob'

export const VECTOR_FORMAT = 1

class Opaque extends Error {}

/**
 * JSON with tags for what JSON can't hold: `{"$undef":true}`, `{"$num":"NaN"|"Infinity"|
 * "-Infinity"|"-0"}`, and `{"$obj":[[key, value], ...]}` for an object with a key starting `$`.
 * Throws for values the native side can't replay.
 */
/**
 * A string as the native side holds it: a lone surrogate (half an emoji, from a slice) becomes
 * U+FFFD, as `toWellFormed()` and every UTF-8 exit of a browser make it. Rust strings can't hold
 * one, and neither can the vector files' JSON readers.
 */
export function wellFormed(s: string): string {
  return (s as unknown as { toWellFormed(): string }).toWellFormed()
}

/**
 * Whether the `Math.random()` being answered was called by three.js's `generateUUID`: three.js
 * draws four for each object's uuid, which native 3D nodes, building no three.js objects, don't.
 * `frames` is how far up the stack to look (a spy's wrapper adds its own).
 */
export function fromThreeUuid(frames = 4): boolean {
  const limit = Error.stackTraceLimit
  Error.stackTraceLimit = frames
  const stack = new Error().stack ?? ''
  Error.stackTraceLimit = limit
  return stack.includes('generateUUID')
}

/** The case being written's three.js object numbers (each case numbers its own from 1). */
let threeIds = new ThreeIds()

/** three.js objects numbered from 1 again, for a run that isn't the node recorder's (a flow's). */
export function freshThreeIds(): void {
  threeIds = new ThreeIds()
}

/** A Physics World's `PhysicsWorld`: its Rapier world, contacts and clock. */
function isPhysicsWorld(v: object): boolean {
  const w = v as { world?: { step?: unknown }; contacts?: unknown; alive?: unknown; acc?: unknown }
  return typeof w.world?.step === 'function' && w.contacts instanceof Map && typeof w.alive === 'boolean' && typeof w.acc === 'number'
}

export function encodeValue(v: unknown, depth = 0): unknown {
  if (v === undefined) return { $undef: true }
  // The Rust core's own object, named as it crosses to the page.
  const own = typeof v === 'string' ? /^handle:(conduyt-board)#\d+$/.exec(v) : null
  if (own) return { $handle: own[1] }
  if (typeof v === 'string') return wellFormed(v)
  if (v === null || typeof v === 'boolean') return v
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return { $num: 'NaN' }
    if (v === Infinity) return { $num: 'Infinity' }
    if (v === -Infinity) return { $num: '-Infinity' }
    if (Object.is(v, -0)) return { $num: '-0' }
    return v
  }
  if (typeof v !== 'object') throw new Opaque(typeof v)
  if (depth > 32) throw new Opaque('deep')
  if (Array.isArray(v)) {
    if (Object.getPrototypeOf(v) !== Array.prototype) throw new Opaque('array subclass')
    // Holes and named properties: native arrays have neither, and copying would hide them.
    const keys = Object.keys(v)
    if (keys.length !== v.length || keys.some((k, i) => k !== String(i))) throw new Opaque('array with holes or properties')
    const out: unknown[] = []
    for (let i = 0; i < v.length; i++) out.push(encodeValue(v[i], depth + 1))
    return out
  }
  // A live object the native side holds as a handle (a CONDUYT board): its kind only.
  const handle = (v as Record<symbol, unknown>)[Symbol.for('latch.handle')]
  if (typeof handle === 'string') return { $handle: handle }
  const proto = Object.getPrototypeOf(v)
  // A Uint8Array itself (not a subclass such as Buffer, not another typed array): its bytes.
  if (proto === Uint8Array.prototype) return { $bytes: [...(v as Uint8Array)] }
  // A Float32Array (EEG blocks): its numbers, each tagged as a number is.
  if (proto === Float32Array.prototype) return { $f32: [...(v as Float32Array)].map((x) => encodeValue(x)) }
  // A Blob made while the recorder watched (tests/helpers/fakeBlob.ts): its type and bytes.
  if (typeof Blob !== 'undefined' && v instanceof Blob) {
    const bytes = blobBytes(v)
    if (!bytes) throw new Opaque(v instanceof File ? 'File' : 'Blob')
    return { $blob: { type: v.type, bytes: { $bytes: [...bytes] } } }
  }
  // A canvas that is a copy of a texture (Render 3D's output): the texture.
  const copied = isFakeCanvas(v) ? copyOf(v) : null
  if (copied !== null) return encodeValue(copied, depth + 1)
  // A canvas a node shows and uploads after each draw (Text to Image's preview): its texture.
  const uploaded = isFakeCanvas(v) ? uploadedAs(v) : undefined
  if (uploaded !== undefined) return encodeValue(uploaded, depth + 1)
  // A three.js scene object, material or geometry: what it draws (threeDescribe.ts).
  if (isThree(v)) return { $three: describeThree(v, threeIds, (x) => encodeValue(x, depth + 1)) }
  // A Physics World (registry/3d/physics.ts): which one, as the native side's handle into its worlds.
  if (isPhysicsWorld(v)) return { $handle: `physics#${threeIds.world(v)}` }
  if (proto !== Object.prototype && proto !== null) {
    throw new Opaque((v as { constructor?: { name?: string } }).constructor?.name ?? 'object')
  }
  const keys = Object.keys(v)
  const rec = v as Record<string, unknown>
  // A buffer of floats between nodes (GPU Particles' Positions, `{ data, stride, count, version }`):
  // its numbers past 48 hashed, as a geometry's are, since it can hold a million of them.
  if (rec.data instanceof Float32Array && typeof rec.stride === 'number' && rec.data.length > 48) {
    const out: Record<string, unknown> = {}
    for (const k of keys) out[wellFormed(k)] = k === 'data' ? { $f32: numbers(rec.data, (x) => encodeValue(x)) } : encodeValue(rec[k], depth + 1)
    return out
  }
  // `$…` keys would read as tags; `__proto__` assigned into `out` would set its prototype and vanish.
  if (keys.some((k) => k.startsWith('$') || k === '__proto__')) return { $obj: keys.map((k) => [wellFormed(k), encodeValue(rec[k], depth + 1)]) }
  const out: Record<string, unknown> = {}
  for (const k of keys) out[wellFormed(k)] = encodeValue(rec[k], depth + 1)
  return out
}

function encodeRecord(r: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(r ?? {})) out[k] = encodeValue(v)
  return out
}

/** Inputs written before the call (`VectorRecorder.encodeInputs`), or why they couldn't be. */
export type EncodedInputs = { inputs: Record<string, unknown> } | { opaque: string }

export interface RecordedRun {
  companion?: { node: string; id: string; controls: Record<string, unknown> }
  inputs?: Record<string, unknown>
  /** The inputs as they were before the call, when the caller wrote them then. */
  encodedInputs?: EncodedInputs
  controls?: Record<string, unknown>
  deltaTime: number
  totalTime: number
  frameCount: number
  outputs?: Map<string, unknown>
  error?: unknown
  /** What `Math.random()` returned during the call, in order. */
  draws?: number[]
  /** What `Date.now()` and `performance.now()` returned during the call, in order. */
  dateNow?: number[]
  perfNow?: number[]
  /** The node's button presses waiting when the call began (`engine/nodePresses.ts`). */
  presses?: string[]
  /** The node's actions run just before the call. */
  actions?: string[]
  /** Stopped and played again just before the call. */
  stopped?: boolean
  wired?: string[]
  /** The engine's frame hooks ran around the call (`beginFrame` before, `endFrame` after). */
  hooks?: boolean
}

/** `<where>.<port>` for each object in `now` that is the one `before` had at that port. */
function sameAs(where: string, now: Record<string, unknown> | undefined, before: Record<string, unknown> | undefined): string[] {
  if (!now || !before) return []
  return Object.entries(now)
    .filter(([k, v]) => typeof v === 'object' && v !== null && before[k] === v)
    .map(([k]) => `${where}.${k}`)
}

/** The scripted network's traffic since the last frame, values tagged; none, without one. */
function netRecord(): NetRecord | undefined {
  const net = (globalThis as { __latchNet?: { take(): { before: NetEvent[]; calls: NetCall[] } } }).__latchNet
  if (!net) return undefined
  const { before, calls } = net.take()
  const out: NetRecord = {}
  if (before.length) {
    const tag = (e: NetEvent): NetEvent =>
      'arrive' in e || 'answer' in e
        ? { ...e, data: encodeValue(e.data) }
        : 'workletPost' in e
          ? { workletPost: [e.workletPost[0], encodeValue(e.workletPost[1])] as [string, unknown] }
          : 'when' in e
          ? { ...e, then: e.then.map(tag) }
          : 'conn' in e && e.config
            ? { ...e, config: encodeValue(e.config) as Record<string, unknown> }
            : e
    out.before = before.map(tag)
  }
  if (calls.length) out.calls = calls.map((c) => c.map((v) => encodeValue(v)) as NetCall)
  return out.before || out.calls ? out : undefined
}

function errorSnapshot(): ErrorSnapshot | undefined {
  const runStart = errorRunStartSeq()
  const recent = errorEventsSince(0).map(({ seq, nodeId, node, type, message }) => ({ seq, nodeId, node, type, message }))
  const current = [...currentNodeErrors()].map(([id, { message, node, type }]) => [id, { message, node, type }] as [string, { message: string; node: string; type: string }])
  return runStart || recent.length || current.length ? { runStart, recent, current } : undefined
}

/** What testNode.ts calls. Kept on globalThis so testNode.ts needs no Node imports. */
/** What an executor read from Math.random and the clocks during one call, in order. */
export interface Readings {
  draws: number[]
  dateNow: number[]
  perfNow: number[]
}

/** What the AI answers that landed between two frames read of the clocks. */
type Landing = Extract<NetEvent, { aiLanded: number }>

export interface VectorRecorder {
  wants(nodeType: string): boolean
  /**
   * Run `fn`, noting what Math.random and the clocks gave it. `given`: what they give it, in
   * order, while there is any (`recorded`).
   */
  watch<T>(fn: () => T | Promise<T>, given?: Readings): Promise<({ value: T } | { error: unknown }) & Readings>
  /**
   * Comparing with an earlier recording (`LATCH_VECTORS_LIKE=<dir>`): what the frame about to run
   * read there, past the first `skip` of each. A node given the same draws and clocks as then
   * must put out the same.
   */
  recorded(nodeType: string, nodeId: string, skip?: Readings): Readings | undefined
  /**
   * And the `Date.now()` that type's next case started from there, stories' starts being multiples
   * of `apart` (a file named by the date is named the same). Undefined when it read no date.
   */
  startedAt(nodeType: string, apart: number): number | undefined
  /** And what the AI answers that landed before that frame read. */
  landing(nodeType: string, nodeId: string): Landing | undefined
  /**
   * A frame's inputs written before the call, when one holds a three.js object: the node it goes
   * to can change it (transform-3d moves it), and the frame must hold it as it arrived. Other
   * inputs are written after the call, as a story may fill one in during it (CONDUYT's board).
   * Pass the result to `record` as `encodedInputs`.
   */
  encodeInputs(nodeType: string, nodeId: string, inputs: Record<string, unknown> | undefined): EncodedInputs | undefined
  record(nodeType: string, nodeId: string, run: RecordedRun): void
  reset(): void
  /** Record nothing from this test file: it mocks what the executors call, so its runs aren't the node's. */
  skipFile(): void
}

function wantedNodes(): ((id: string) => boolean) {
  const sel = process.env.LATCH_VECTORS_NODES
  if (sel === 'all') return () => true
  const ids = sel
    ? sel.split(',').map((s) => s.trim()).filter(Boolean)
    : (JSON.parse(fs.readFileSync(path.resolve('native/ported.json'), 'utf8')) as string[])
  const set = new Set(ids)
  return (id) => set.has(id)
}

export function installVectorRecorder(dir: string): void {
  const wants = wantedNodes()
  // node type → cases, in the order they started
  const byType = new Map<string, Case[]>()
  // node id → the open case for it and the node type that owns it
  const open = new Map<string, { type: string; c: Case; ids: ThreeIds; last?: { inputs: Record<string, unknown>; controls: Record<string, unknown> } }>()
  let testFile = ''
  let skipped = false

  const like = process.env.LATCH_VECTORS_LIKE
  const earlier = new Map<string, Case[]>()
  const earlierCases = (type: string): Case[] => {
    let cases = earlier.get(type)
    if (!cases) {
      const source = path.relative(process.cwd(), expect.getState().testPath ?? 'unknown')
      const file = path.join(like ?? '', type, `${source.replace(/[\\/]/g, '__')}.json`)
      cases = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as NodeVectorFile).cases : []
      earlier.set(type, cases)
    }
    return cases
  }

  /** The frame about to run, as the earlier recording has it. */
  const earlierFrame = (type: string, nodeId: string) => {
    const entry = open.get(nodeId)
    const cases = byType.get(type) ?? []
    const [c, f] = entry?.type === type ? [cases.indexOf(entry.c), entry.c.frames.length] : [cases.length, 0]
    return earlierCases(type)[c]?.frames[f]
  }

  /** The open case for `nodeId`, or a new one if there is none or another type had it. */
  const caseFor = (type: string, nodeId: string) => {
    const state = expect.getState()
    testFile ||= path.relative(process.cwd(), state.testPath ?? 'unknown')
    let entry = open.get(nodeId)
    if (!entry || entry.type !== type) {
      const c: Case = {
        test: state.currentTestName ?? '',
        nodeId,
        dirty: entry !== undefined,
        opaque: false,
        frames: [],
      }
      entry = { type, c, ids: new ThreeIds() }
      open.set(nodeId, entry)
      const list = byType.get(type) ?? []
      list.push(c)
      byType.set(type, list)
    }
    return entry
  }

  const recorder: VectorRecorder = {
    wants,
    recorded(type, nodeId, skip) {
      const frame = like ? earlierFrame(type, nodeId) : undefined
      return frame && {
        draws: (frame.random ?? []).slice(skip?.draws.length ?? 0),
        dateNow: (frame.dateNow ?? []).slice(skip?.dateNow.length ?? 0),
        perfNow: (frame.perfNow ?? []).slice(skip?.perfNow.length ?? 0),
      }
    },
    startedAt(type, apart) {
      const frames = (like && earlierCases(type)[byType.get(type)?.length ?? 0]?.frames) || []
      const dates = frames.flatMap((f) => [...(f.dateNow ?? []), ...(f.net?.before ?? []).flatMap((e) => ('dateNow' in e ? [e.dateNow].flat() : []))])
      const first = dates.at(0)
      return first === undefined ? undefined : Math.floor(first / apart) * apart
    },
    landing(type, nodeId) {
      if (!like) return undefined
      return earlierFrame(type, nodeId)?.net?.before?.find((e): e is Landing => 'aiLanded' in e)
    },
    async watch(fn, given) {
      const readings: Readings = { draws: [], dateNow: [], perfNow: [] }
      const random = Math.random
      const dateNow = Date.now
      const perf = globalThis.performance
      const perfNow = perf?.now
      Math.random = () => {
        // three.js draws four for each object's uuid (generateUUID), which a native 3D node,
        // building no three.js objects, doesn't: not the node's draws.
        if (fromThreeUuid()) return random()
        const d = given?.draws[readings.draws.length] ?? random()
        readings.draws.push(d)
        return d
      }
      Date.now = () => {
        const t = given?.dateNow[readings.dateNow.length] ?? dateNow()
        readings.dateNow.push(t)
        return t
      }
      // Quiet while it runs: vitest stamps each console line with Date.now(), which would be
      // recorded as the node's reading (a browser's console reads no clock the page can see).
      const quiet = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => {
        const f = console[k]
        console[k] = () => {}
        return [k, f] as const
      })
      // happy-dom stamps each Event it makes (an AbortSignal's `abort`, say) with
      // `performance.now()`; a browser stamps events from its own clock, not through the page's
      // function, so that read isn't the node's.
      // Nor is vitest timing the modules it loads (`trackFetchTime`), as a node's dynamic
      // `import()` makes it do: a browser's module loader reads no clock the page sees either.
      const eventStamp = (): boolean => {
        const stack = new Error().stack ?? ''
        return (
          /happy-dom[\\/]lib[\\/]event[\\/]Event\.js/.test(stack) ||
          /at trackFetchTime \(.*vitest[\\/]dist[\\/]/.test(stack) ||
          // Rapier's step times itself (its profiler's clock, read even with the counters off): the
          // node reads no clock there, and natively the linked crate's reads aren't the page's.
          /@dimforge[\\/]rapier3d-compat[\\/]/.test(stack)
        )
      }
      if (perf && perfNow) {
        perf.now = () => {
          if (eventStamp()) return perfNow.call(perf)
          const t = given?.perfNow[readings.perfNow.length] ?? perfNow.call(perf)
          readings.perfNow.push(t)
          return t
        }
      }
      try {
        const value = await fn()
        return { value, ...readings }
      } catch (error) {
        return { error, ...readings }
      } finally {
        Math.random = random
        Date.now = dateNow
        for (const [k, f] of quiet) console[k] = f
        if (perf && perfNow) perf.now = perfNow
      }
    },
    skipFile() {
      skipped = true
    },
    encodeInputs(type, nodeId, inputs) {
      const three = (v: unknown) => typeof v === 'object' && v !== null && isThree(v)
      if (skipped || !wants(type) || !Object.values(inputs ?? {}).some((v) => three(v) || (Array.isArray(v) && v.some(three)))) return undefined
      threeIds = caseFor(type, nodeId).ids
      try {
        return { inputs: encodeRecord(inputs) }
      } catch (e) {
        if (!(e instanceof Opaque)) throw e
        return { opaque: e.message }
      }
    },
    record(type, nodeId, run) {
      if (skipped || !wants(type)) return
      const entry = caseFor(type, nodeId)
      threeIds = entry.ids
      const c = entry.c
      let frame: Frame
      try {
        const pre = run.encodedInputs
        if (pre && 'opaque' in pre) throw new Opaque(pre.opaque)
        frame = {
          inputs: pre ? pre.inputs : encodeRecord(run.inputs),
          controls: encodeRecord(run.controls),
          dt: encodeValue(run.deltaTime),
          t: encodeValue(run.totalTime),
          frame: encodeValue(run.frameCount),
        }
        if (run.companion) frame.companion = { ...run.companion, controls: encodeRecord(run.companion.controls) }
        if (run.draws?.length) frame.random = run.draws
        if (run.dateNow?.length) frame.dateNow = run.dateNow
        if (run.perfNow?.length) frame.perfNow = run.perfNow
        if (run.presses?.length) frame.presses = run.presses
        if (run.actions?.length) frame.actions = run.actions
        if (run.stopped) frame.stopped = true
        if (run.wired?.length) frame.wired = run.wired
        if (run.hooks) frame.hooks = true
        // An object given again (the grid's frames share theirs): the same one, which `Object.is`
        // and `!==` tell from an equal copy.
        const same = [
          ...sameAs('inputs', run.inputs, entry.last?.inputs),
          ...sameAs('controls', run.controls, entry.last?.controls),
        ]
        if (same.length) frame.same = same
        entry.last = { inputs: { ...run.inputs }, controls: { ...run.controls } }
        const errors = errorSnapshot()
        if (errors) frame.errors = errors
        const net = netRecord()
        if (net) frame.net = net
        if ('error' in run) {
          frame.error = String((run.error as Error)?.message ?? run.error)
        } else if (run.outputs instanceof Map) {
          const out: Record<string, unknown> = {}
          for (const [k, v] of run.outputs) out[k] = encodeValue(v)
          frame.out = out
        } else {
          throw new Opaque('no output Map')
        }
      } catch (e) {
        if (!(e instanceof Opaque)) throw e
        c.opaque = true
        frame = { inputs: {}, controls: {}, dt: 0, t: 0, frame: 0, error: `opaque: ${e.message}` }
      }
      c.frames.push(frame)
    },
    reset() {
      open.clear()
    },
  }
  ;(globalThis as { __latchVectors?: VectorRecorder }).__latchVectors = recorder

  afterAll(() => {
    if (byType.size === 0) return
    const slug = testFile.replace(/[\\/]/g, '__')
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
    const locale = new Intl.NumberFormat().resolvedOptions().locale
    for (const [type, cases] of byType) {
      const out = path.join(dir, type)
      fs.mkdirSync(out, { recursive: true })
      fs.writeFileSync(
        path.join(out, `${slug}.json`),
        JSON.stringify({ format: VECTOR_FORMAT, node: type, source: testFile, timeZone, locale, cases } satisfies NodeVectorFile),
      )
    }
  })
}
