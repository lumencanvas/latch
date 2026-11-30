import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { Node } from '@vue-flow/core'
import { ExecutionEngine, createExecutionContext, type ExecutionContext } from '@/engine/ExecutionEngine'
import { clearAllOverrides, clearOverride, getOverrides, overridesVersion, setOverride } from '@/engine/overrides'
import { collectedLifecycles } from '@/engine/nodeState'

/** E12: the runtime override layer (scene morphs, MIDI CC) between the store and the executors. */
const node = (id: string, nodeType: string, data: Record<string, unknown> = {}) =>
  ({ id, type: 'default', position: { x: 0, y: 0 }, data: { nodeType, ...data } }) as unknown as Node

beforeEach(() => {
  setActivePinia(createPinia())
  clearAllOverrides()
})

describe('override layer', () => {
  it('ranks an override above a wired input and the control in ctx', () => {
    const ctx = createExecutionContext({
      nodeId: 'n', inputs: new Map([['gain', 0.2]]), controls: new Map([['gain', 0.5]]),
      overrides: new Map([['gain', 0.9]]), definition: {} as never, deltaTime: 0, totalTime: 0, frameCount: 0,
    })
    expect(ctx.num('gain')).toBe(0.9)
    const plain = createExecutionContext({
      nodeId: 'n', inputs: new Map([['gain', 0.2]]), controls: new Map([['gain', 0.5]]),
      definition: {} as never, deltaTime: 0, totalTime: 0, frameCount: 0,
    })
    expect(plain.num('gain')).toBe(0.2)
  })

  it('reaches executors every frame without touching the node data, pure nodes included', async () => {
    const engine = new ExecutionEngine()
    const seen: unknown[] = []
    let runs = 0
    engine.registerExecutor('pure-probe', (ctx: ExecutionContext) => {
      runs++
      seen.push(ctx.controls.get('level'))
      return new Map([['out', ctx.num('level')]])
    }, { pure: true })
    const n = node('p', 'pure-probe', { level: 1 })
    engine.setExecutionMode('dirty') // the mode that skips unchanged pure nodes
    engine.updateGraph([n], [])
    for (let i = 0; i < 3; i++) await engine.executeFrame() // settle
    const settled = runs
    await engine.executeFrame()
    expect(runs).toBe(settled) // pure and unchanged: skipped
    setOverride('p', 'level', 7)
    await engine.executeFrame() // the override counts as a change
    expect([runs, seen.at(-1)]).toEqual([settled + 1, 7])
    clearOverride('p', 'level')
    await engine.executeFrame()
    expect([runs, seen.at(-1)]).toEqual([settled + 2, 1])
    expect((n.data as Record<string, unknown>).level).toBe(1) // the store's copy is untouched
  })

  it('reaches nodes in full mode too', async () => {
    const engine = new ExecutionEngine()
    let got: unknown
    engine.registerExecutor('probe', (ctx: ExecutionContext) => {
      got = ctx.num('level')
      return new Map()
    })
    engine.updateGraph([node('q', 'probe', { level: 1 })], [])
    setOverride('q', 'level', 3)
    await engine.executeFrame()
    expect(got).toBe(3)
  })

  it('drops a deleted node\'s overrides and reports changes', () => {
    const v0 = overridesVersion()
    setOverride('a', 'x', 1)
    setOverride('a', 'x', 1) // same value: no change
    setOverride('b', 'y', 2)
    expect(overridesVersion()).toBe(v0 + 2)
    for (const l of collectedLifecycles()) l.gc(new Set(['b']))
    expect(getOverrides('a')).toBeUndefined()
    expect(getOverrides('b')?.get('y')).toBe(2)
  })
})
