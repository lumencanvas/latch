import { vi } from 'vitest'
import { createExecutionContext, type ExecutionContext } from '@/engine/ExecutionEngine'
import { getOverrides } from '@/engine/overrides'
import { collectedLifecycles } from '@/engine/nodeState'
import { pendingPresses } from '@/engine/nodePresses'
import type { NodeSpec } from '@/engine/defineNode'

/**
 * Isolated node-test helper (authoring DX). Run a co-located node's executor with a
 * FAITHFUL `ExecutionContext` — built by the engine's own `createExecutionContext`, so
 * `ctx.num/bool/str/trig/level` coerce exactly as they do at runtime (not a hand-rolled fake).
 * No engine, no graph, no upstream re-fire — just the one node.
 *
 * Usage (co-locate a `node.test.ts` next to `node.ts`):
 *   import spec from './node'
 *   import { runNode, resetNodeState } from '../../../../tests/helpers/testNode'
 *   beforeEach(resetNodeState)                       // only if the node is stateful
 *   const out = await runNode(spec, { inputs: { a: 1 }, controls: { min: 0 } })
 *   expect(out.get('result')).toBe(...)
 */
export interface RunNodeOptions {
  inputs?: Record<string, unknown>
  controls?: Record<string, unknown>
  nodeId?: string
  deltaTime?: number
  totalTime?: number
  frameCount?: number
  /** What `performance.now()` reads during the call; unset, the real clock. */
  perfNow?: number
  /** What `Date.now()` reads during the call (ms since 1970); unset, the real clock. */
  dateNow?: number
  /** A node the executor runs first, recorded with the frame (see VectorFrame.companion). */
  companion?: Companion
  /** The node's actions the caller ran just before this frame, recorded with it (VectorFrame.actions). */
  actions?: string[]
  /**
   * What those actions read (`watchActions`): recorded ahead of the call's own readings, as a
   * native node takes its presses first in the frame.
   */
  actionReadings?: Readings
  /** The caller stopped and played again just before this frame (VectorFrame.stopped). */
  stopped?: boolean
  /** The node's output ports with a wire (`ctx.connectedOutputs`; VectorFrame.wired). */
  wired?: string[]
  /** The engine's frame hooks run around the call (VectorFrame.hooks). */
  hooks?: boolean
}

/** What the AI answers landing before `nodeId`'s next frame read in the recording being compared with. */
export const recordedLanding = (type: string, nodeId: string) => vectors()?.landing(type, nodeId)

/** Clock readings and `Math.random` draws, in order. */
export interface Readings {
  draws: number[]
  dateNow: number[]
  perfNow: number[]
}

/**
 * Run a node's button action (`fn`) as its frame's recording watches the node: what it reads goes
 * with the frame (`actionReadings`). What it throws is swallowed, as the node's face shows it.
 */
export async function watchActions(fn: () => unknown): Promise<Readings | undefined> {
  const rec = vectors()
  if (!rec) {
    try {
      await fn()
    } catch {
      // Shown on the button (nodeActions.ts), not on the node.
    }
    return undefined
  }
  const r = await rec.watch(async () => fn())
  return { draws: r.draws, dateNow: r.dateNow, perfNow: r.perfNow }
}

/** A node run just before the recorded one in its frame, feeding it: the CONDUYT Board for a pin node. */
export interface Companion {
  node: string
  id: string
  controls: Record<string, unknown>
}

/**
 * The vector recorder (tests/helpers/vectorRecorder.ts), present only when tests run with
 * `LATCH_VECTORS=<dir>`. Typed here so this file needs no Node imports (it's type-checked with src).
 */
type EncodedInputsHook = { inputs: Record<string, unknown> } | { opaque: string }
interface VectorRecorderHook {
  wants(nodeType: string): boolean
  watch<T>(fn: () => T | Promise<T>, given?: Readings): Promise<({ value: T } | { error: unknown }) & Readings>
  /** What this frame read in the recording being compared with, past `skip`. */
  recorded(nodeType: string, nodeId: string, skip?: Readings): Readings | undefined
  /** What the AI answers that landed before it read of the clocks. */
  landing(nodeType: string, nodeId: string): { perfNow: number[]; dateNow?: number[] } | undefined
  /** The inputs written before the call, when one is a three.js object (the node may change it). */
  encodeInputs(nodeType: string, nodeId: string, inputs: Record<string, unknown> | undefined): EncodedInputsHook | undefined
  record(nodeType: string, nodeId: string, run: {
    inputs?: Record<string, unknown>
    encodedInputs?: EncodedInputsHook
    controls?: Record<string, unknown>
    deltaTime: number
    totalTime: number
    frameCount: number
    outputs?: Map<string, unknown>
    error?: unknown
    draws?: number[]
    dateNow?: number[]
    perfNow?: number[]
    presses?: string[]
    actions?: string[]
    stopped?: boolean
    wired?: string[]
    hooks?: boolean
  }): void
  reset(): void
}
const vectors = (): VectorRecorderHook | undefined =>
  (globalThis as { __latchVectors?: VectorRecorderHook }).__latchVectors

/**
 * The Rust nodes in place of the TypeScript executors (tests/helpers/coreNode.ts), present only
 * when tests run with `LATCH_ENGINE=core`.
 */
export interface CoreHook {
  /** Loads the core (tests/setup.ts, before a file's tests). */
  load(): Promise<void>
  /** `spec` with the core's executor, if the core has the node; else `spec`. */
  on(spec: NodeSpec): NodeSpec
  /** What the core's nodes do with the answers that have come. */
  settle(): void
  /** It is `at` ms into the run now: what comes from here on comes then. */
  time(at: number): void
  /** What the core's nodes do between frames: their timers due, what arrived. */
  between(): void
  /** After a Stop: what the nodes share starts again, as a page's modules do when it's loaded. */
  fresh(): void
}
export const onCore = (spec: NodeSpec): NodeSpec => (globalThis as { __latchCore?: CoreHook }).__latchCore?.on(spec) ?? spec
/** What the core's nodes set going with the page, followed to its end: each answer may ask the next. */
export const landCore = async (settle: () => Promise<unknown>): Promise<void> => {
  if (!(globalThis as { __latchCore?: CoreHook }).__latchCore) return
  for (let i = 0; i < 8; i++) {
    await settle()
    settleCore()
  }
}
/** The time between two frames, as the page's engine gives it to the core: what is due then happens before the next. */
export const betweenCoreFrames = async (settle: () => Promise<unknown>, at: number): Promise<void> => {
  const core = (globalThis as { __latchCore?: CoreHook }).__latchCore
  if (!core) return
  core.time(at)
  for (let i = 0; i < 8; i++) {
    await settle()
    core.between()
  }
  await settle()
}
export const settleCore = (): void => (globalThis as { __latchCore?: CoreHook }).__latchCore?.settle()

/**
 * Run `spec.executor` once and return its output Map. Handles sync and async executors. With
 * `perfNow` or `dateNow`, `performance.now()` or `Date.now()` reads that during the call.
 */
export async function runNode(spec: NodeSpec, opts: RunNodeOptions = {}): Promise<Map<string, unknown>> {
  const perf = opts.perfNow === undefined ? undefined : vi.spyOn(performance, 'now').mockReturnValue(opts.perfNow)
  const date = opts.dateNow === undefined ? undefined : vi.spyOn(Date, 'now').mockReturnValue(opts.dateNow)
  try {
    return await runOnce(spec, opts)
  } finally {
    perf?.mockRestore()
    date?.mockRestore()
  }
}

async function runOnce(given: NodeSpec, opts: RunNodeOptions): Promise<Map<string, unknown>> {
  const spec = onCore(given)
  const nodeId = opts.nodeId ?? 'test-node'
  const deltaTime = opts.deltaTime ?? 1 / 60
  const totalTime = opts.totalTime ?? 0
  const frameCount = opts.frameCount ?? 0
  const ctx: ExecutionContext = createExecutionContext({
    nodeId,
    inputs: new Map(Object.entries(opts.inputs ?? {})),
    controls: new Map(Object.entries(opts.controls ?? {})),
    // The node's runtime overrides (a handle it's dragging), read before its controls as the
    // engine hands them over.
    overrides: getOverrides(nodeId),
    definition: spec.definition,
    deltaTime,
    totalTime,
    frameCount,
    ...(opts.wired ? { connectedOutputs: new Set(opts.wired) } : {}),
  })
  const rec = vectors()
  if (!rec?.wants(spec.definition.id)) return (await spec.executor(ctx)) as Map<string, unknown>
  // Recording: the same call, watched for clock readings and Math.random draws, then written as a
  // frame with the button presses waiting for it (an input the frame doesn't carry).
  const presses = pendingPresses(nodeId)
  const encodedInputs = rec.encodeInputs(spec.definition.id, nodeId, opts.inputs)
  const pre = opts.actionReadings
  const r = await rec.watch(() => spec.executor(ctx), rec.recorded(spec.definition.id, nodeId, pre))
  const base = { companion: opts.companion, inputs: opts.inputs, encodedInputs, controls: opts.controls, deltaTime, totalTime, frameCount, draws: [...(pre?.draws ?? []), ...r.draws], dateNow: [...(pre?.dateNow ?? []), ...r.dateNow], perfNow: [...(pre?.perfNow ?? []), ...r.perfNow], presses, actions: opts.actions, stopped: opts.stopped, wired: opts.wired, hooks: opts.hooks }
  if ('error' in r) {
    rec.record(spec.definition.id, nodeId, { ...base, error: r.error })
    throw r.error
  }
  rec.record(spec.definition.id, nodeId, { ...base, outputs: r.value as Map<string, unknown> })
  return r.value as Map<string, unknown>
}

/**
 * Drive a stateful node across several frames with the SAME `nodeId` (state persists between
 * calls). Returns each frame's output Map. Call `resetNodeState()` first for a clean slate.
 */
export async function runFrames(
  spec: NodeSpec,
  frames: Array<Omit<RunNodeOptions, 'nodeId'>>,
  nodeId = 'test-node',
): Promise<Array<Map<string, unknown>>> {
  const out: Array<Map<string, unknown>> = []
  for (const f of frames) out.push(await runNode(spec, { ...f, nodeId }))
  return out
}

/**
 * Reset EVERY `defineNodeState` store (the same drain the engine runs on stop). Put in a
 * `beforeEach` when testing a stateful node so cases don't leak state into each other.
 */
export function resetNodeState(): void {
  for (const l of collectedLifecycles()) l.disposeAll()
  vectors()?.reset()
}

/**
 * Stop, then every node gone (each lifecycle's `gc` with none left): what a fresh page has. Stop
 * alone keeps what a deleted node would lose (a chat reply's state, kept after Stop as in the
 * app). The vector harnesses use this between cases, which reuse node ids from one node type to
 * the next, so no case starts on what another left: the native replay starts each on fresh state.
 */
export function freshNodeState(): void {
  stopNodes()
  ;(globalThis as { __latchCore?: CoreHook }).__latchCore?.fresh()
  vectors()?.reset()
}

/**
 * Stop, then Play: every node's state disposed, as the Stop button does, then the engine's start
 * hooks (`onStart`: what Stop flagged disposed, so a late answer is dropped, works again). A
 * recording goes on in its case.
 */
export function stopNodes(): void {
  for (const l of collectedLifecycles()) l.disposeAll()
  for (const l of collectedLifecycles()) l.gc(new Set())
  for (const l of collectedLifecycles()) l.onStart?.()
}
