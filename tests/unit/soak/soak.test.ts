/**
 * Soak harness (K1, installations plan 1.13.0): an installation runs for days, so the engine is
 * driven through simulated hours of frames on the example flows that need no camera, microphone,
 * hardware, network or model, and what a leak would grow is checked to stay flat: per-node state,
 * live timers and (when `--expose-gc` is on) the heap.
 *
 * In the normal test run it covers twelve simulated seconds per flow, so the harness keeps working.
 * For a real soak: `npm run test:soak` (SOAK_MINUTES, default 60, per flow).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { Node, Edge } from '@vue-flow/core'
// Components before '@/registry' (circular-init hazard, see nodeRegistry.test.ts).
import '@/registry/components'
import { initializeNodeRegistry } from '@/registry'
import { ExecutionEngine, type NodeExecutorFn } from '@/engine/ExecutionEngine'
import { engineApp } from '@/stores/engineApp'
import { builtinExecutors } from '../../helpers/builtins'
import { collectedLifecycles, defineNodeState } from '@/engine/nodeState'
import { flowSnippets as FLOW_SNIPPETS } from '@/data/flow-snippets'

const MINUTES = Number(process.env.SOAK_MINUTES ?? 0.2)
const FPS = 60
/** Categories that need a GPU or audio device the test environment doesn't have. */
const NEEDS_DEVICE = /^(visual|3d|audio|ai|characters|clasp|connectivity|outputs|opencv|inputs)$/

const flows = FLOW_SNIPPETS.filter((s) => !s.requires?.length && !NEEDS_DEVICE.test(s.category))

let clock = 0
let live = 0
const realSetTimeout = globalThis.setTimeout
const realClearTimeout = globalThis.clearTimeout
const realSetInterval = globalThis.setInterval
const realClearInterval = globalThis.clearInterval

beforeAll(() => {
  setActivePinia(createPinia())
  initializeNodeRegistry()
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  // Count timers that are set and not yet run or cleared.
  const pending = new Set<unknown>()
  globalThis.setTimeout = ((fn: () => void, ms?: number, ...a: unknown[]) => {
    const t: unknown = realSetTimeout(() => { pending.delete(t); live = pending.size; fn() }, ms, ...a)
    pending.add(t)
    live = pending.size
    return t
  }) as typeof setTimeout
  globalThis.clearTimeout = ((t: ReturnType<typeof setTimeout>) => { pending.delete(t); live = pending.size; realClearTimeout(t) }) as typeof clearTimeout
  globalThis.setInterval = ((fn: () => void, ms?: number, ...a: unknown[]) => {
    const t: unknown = realSetInterval(fn, ms, ...a)
    pending.add(t)
    live = pending.size
    return t
  }) as typeof setInterval
  globalThis.clearInterval = ((t: ReturnType<typeof setInterval>) => { pending.delete(t); live = pending.size; realClearInterval(t) }) as typeof clearInterval
})
afterAll(() => {
  globalThis.setTimeout = realSetTimeout
  globalThis.clearTimeout = realClearTimeout
  globalThis.setInterval = realSetInterval
  globalThis.clearInterval = realClearInterval
  vi.restoreAllMocks()
})

function stateSize(): number {
  let n = 0
  for (const l of collectedLifecycles()) n += l.size?.() ?? 0
  return n
}

const heap = () => {
  ;(globalThis as { gc?: () => void }).gc?.()
  return process.memoryUsage().heapUsed
}

interface SoakResult {
  atWarmup: { state: number; timers: number; heap: number }
  peak: { state: number; timers: number }
  grownHeap: number
  nodes: number
}

async function soak(nodes: Node[], edges: Edge[], frames: number, extra: Record<string, NodeExecutorFn> = {}): Promise<SoakResult> {
  const engine = new ExecutionEngine(engineApp())
  for (const [type, fn] of Object.entries({ ...builtinExecutors, ...extra })) engine.registerExecutor(type, fn)
  engine.registerLifecycles(collectedLifecycles())
  engine.updateGraph(nodes, edges)
  const warmup = Math.min(Math.floor(frames / 10), 600)
  let atWarmup = { state: 0, timers: 0, heap: 0 }
  const peak = { state: 0, timers: 0 }
  for (let i = 0; i < frames; i++) {
    clock += 1000 / FPS
    await engine.executeFrame()
    // Let timers that are due run (a timer-heavy leak shows up as a growing count).
    if (i % 60 === 0) await new Promise((r) => realSetTimeout(r, 0))
    if (i === warmup) atWarmup = { state: stateSize(), timers: live, heap: heap() }
    if (i > warmup) {
      peak.state = Math.max(peak.state, stateSize())
      peak.timers = Math.max(peak.timers, live)
    }
  }
  const grownHeap = heap() - atWarmup.heap
  engine.stop()
  return { atWarmup, peak, grownHeap, nodes: nodes.length }
}

describe(`soak: ${MINUTES} simulated minute(s) per example flow`, () => {
  it('has flows to run', () => {
    expect(flows.map((f) => f.id).length).toBeGreaterThan(2)
  })

  it('catches a leak (a control: a node that starts a timer every frame and keeps state per frame)', async () => {
    const leaky = defineNodeState<number>({ label: 'zz-leaky' })
    let n = 0
    const r = await soak([{ id: 'leak', type: 'custom', position: { x: 0, y: 0 }, data: { nodeType: 'zz-leaky' } }] as unknown as Node[], [], 300, {
      'zz-leaky': () => {
        globalThis.setTimeout(() => {}, 3_600_000)
        leaky.set(`leak-${n++}`, n)
        return new Map()
      },
    })
    // Each check on its own catches its leak (a broken timer count would pass a combined check).
    expect(r.peak.state, 'state growth caught').toBeGreaterThan(r.atWarmup.state + r.nodes)
    expect(r.peak.timers, 'timer growth caught').toBeGreaterThan(r.atWarmup.timers + 4)
    leaky.disposeAll()
  })

  for (const snippet of flows) {
    it(`${snippet.id}: node state, timers and heap stay flat`, async () => {
      const nodes = snippet.nodes.map((n) => ({ id: n.id, type: 'custom', position: n.position, data: { nodeType: n.type, ...n.data } })) as unknown as Node[]
      const r = await soak(nodes, snippet.edges as unknown as Edge[], Math.round(MINUTES * 60 * FPS))
      expect(r.peak.state, 'per-node state entries').toBeLessThanOrEqual(r.atWarmup.state + r.nodes)
      expect(r.peak.timers, 'live timers').toBeLessThanOrEqual(r.atWarmup.timers + 4)
      if ((globalThis as { gc?: unknown }).gc) expect(r.grownHeap, 'heap growth (bytes)').toBeLessThan(20 * 1024 * 1024)
      expect(stateSize(), 'state left after Stop').toBe(0)
    }, Math.max(30_000, MINUTES * 60_000))
  }
})
