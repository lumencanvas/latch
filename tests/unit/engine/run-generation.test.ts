import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { Node, Edge } from '@vue-flow/core'
import { ExecutionEngine } from '@/engine/ExecutionEngine'
import { engineApp } from '@/stores/engineApp'

/**
 * A frame, node or result from a run that Stop ended must not keep going. A node still awaiting
 * (a model, a camera frame) when Stop was pressed used to come back and run everything after it,
 * re-creating what Stop had disposed; and a frame that never finished blocked every later run.
 */
const node = (id: string, nodeType: string): Node => ({ id, type: 'default', position: { x: 0, y: 0 }, data: { nodeType } }) as unknown as Node
const edge = (s: string, t: string): Edge => ({ id: `${s}->${t}`, source: s, target: t, sourceHandle: 'out', targetHandle: 'in' }) as unknown as Edge
const flush = () => new Promise((r) => setTimeout(r, 0))
/** One frame through the engine's frame driver (what the rAF loop calls), uncapped. */
const frame = (e: ExecutionEngine, now: number) =>
  (e as unknown as { driver: { runFrame(now: number, cap: number): Promise<void> } }).driver.runFrame(now, 0)

describe('ExecutionEngine run generation', () => {
  let engine: ExecutionEngine
  beforeEach(() => {
    setActivePinia(createPinia())
    engine = new ExecutionEngine(engineApp())
    vi.stubGlobal('requestAnimationFrame', () => 0)
    vi.stubGlobal('cancelAnimationFrame', () => {})
  })

  it('runs nothing after Stop from a frame that was still awaiting', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const after = vi.fn(() => new Map())
    engine.registerExecutor('slow', async () => { await gate; return new Map([['out', 1]]) })
    engine.registerExecutor('after', after)
    engine.updateGraph([node('a', 'slow'), node('b', 'after')], [edge('a', 'b')])
    engine.start()
    const running = frame(engine, 1000)
    await flush()
    engine.stop()
    release()
    await running
    expect(after).not.toHaveBeenCalled() // the synth after a model did not come back
  })

  it('recovers from a node that never finishes: Stop then Play runs frames again', async () => {
    let hang = true
    const ran = vi.fn()
    engine.registerExecutor('maybeHang', () => (hang ? new Promise<Map<string, unknown>>(() => {}) : (ran(), new Map())))
    engine.updateGraph([node('h', 'maybeHang')], [])
    engine.start()
    void frame(engine, 1000) // never settles
    await flush()
    engine.stop()
    hang = false
    engine.start()
    await frame(engine, 5000)
    expect(ran).toHaveBeenCalledTimes(1)
  })

  it('skips a node deleted while the frame awaited an earlier one', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const removed = vi.fn(() => new Map())
    engine.registerExecutor('slow', async () => { await gate; return new Map() })
    engine.registerExecutor('removed', removed)
    engine.updateGraph([node('a', 'slow'), node('x', 'removed')], [edge('a', 'x')])
    engine.start()
    const running = frame(engine, 1000)
    await flush()
    engine.updateGraph([node('a', 'slow')], [])
    release()
    await running
    expect(removed).not.toHaveBeenCalled()
    engine.stop()
  })
})
