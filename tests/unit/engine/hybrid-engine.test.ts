/**
 * The browser app on the Rust core (engine/hybrid): the core runs its own node types and hands
 * every other one to the page's executor, mid-frame. Needs the core built (`npm run build:core`);
 * the whole-flow comparison is tests/unit/vectors/flows.test.ts with LATCH_ENGINE=hybrid.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { setActivePinia, createPinia } from 'pinia'
import type { Node, Edge } from '@vue-flow/core'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { builtinExecutors } from '@/engine/executors'
import { HybridEngine, loadCore, runInTypeScript, rustCoreChosen } from '@/engine/hybrid'
import { coreTypes, engineInUse } from '@/engine/hybrid/status'
import type { CoreModule } from '@/engine/hybrid/core'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { useRuntimeStore } from '@/stores/runtime'
import { allNodes } from '@/registry'
import { clearAllOverrides, getOverrides, setOverride } from '@/engine/overrides'
import { press } from '@/engine/nodePresses'

const WASM = path.resolve('src/renderer/engine/hybrid/pkg/core_bg.wasm')

let n = 0
const node = (id: string, nodeType: string, data: Record<string, unknown> = {}): Node =>
  ({ id, type: 'custom', position: { x: 0, y: 0 }, data: { nodeType, ...data } }) as unknown as Node
const edge = (source: string, sourceHandle: string, target: string, targetHandle: string): Edge =>
  ({ id: `e${++n}`, source, sourceHandle, target, targetHandle }) as unknown as Edge
const def = (id: string, inputs: NodeDefinition['inputs'], outputs: NodeDefinition['outputs'], controls: NodeDefinition['controls'] = []): NodeDefinition =>
  ({ id, name: id, version: '1.0.0', category: 'custom', description: '', icon: 'circle', platforms: ['web'], inputs, outputs, controls }) as NodeDefinition

class Texture {}

describe.skipIf(!fs.existsSync(WASM))('the Rust core with the page\'s nodes', () => {
  let engine: HybridEngine

  beforeEach(async () => {
    setActivePinia(createPinia())
    const store = useNodesStore()
    for (const d of allNodes) store.register(d)
    engine = new HybridEngine(() => loadCore(fs.readFileSync(WASM)))
    expect(await engine.ready).toBe(true)
    // The status bar says the core runs the next frames from when it has loaded.
    expect(engineInUse.value).toBe('rust')
  })

  afterEach(() => {
    engine.stop()
    engine.dispose()
    clearAllOverrides()
  })

  it('runs a page node between two of its own, in run order, every frame', async () => {
    useNodesStore().register(def('custom:double', [{ id: 'x', type: 'number', label: 'X' }], [{ id: 'y', type: 'number', label: 'Y' }]))
    const seen: unknown[] = []
    engine.registerExecutor('custom:double', (ctx: ExecutionContext) => {
      seen.push([ctx.inputs.get('x'), ctx.frameCount, [...(ctx.connectedOutputs ?? [])]])
      return new Map([['y', (ctx.inputs.get('x') as number) * 2]])
    })
    engine.updateGraph(
      [node('a', 'constant', { value: 3 }), node('d', 'custom:double'), node('m', 'multiply')],
      [edge('a', 'value', 'd', 'x'), edge('d', 'y', 'm', 'a'), edge('a', 'value', 'm', 'b')],
    )
    expect(engine.usingCore).toBe(true)
    expect(engine.nativeTypes.has('multiply')).toBe(true)
    await engine.executeFrame()
    await engine.executeFrame()
    expect(seen).toEqual([[3, 1, ['y']], [3, 2, ['y']]])
    expect(engine.getOutputValue('m', 'result')).toBe(18)
    expect(engine.getOutputValue('d', 'y')).toBe(6)
    expect(useRuntimeStore().nodeMetrics.get('m')?.outputValues).toEqual({ result: 18 })
  })

  it('gives a page node what another gave, the same object, through its own nodes', async () => {
    const store = useNodesStore()
    store.register(def('custom:make', [], [{ id: 'tex', type: 'any', label: 'T' }, { id: 'list', type: 'any', label: 'L' }]))
    store.register(def('custom:take', [{ id: 'tex', type: 'any', label: 'T' }, { id: 'list', type: 'any', label: 'L' }], []))
    const tex = new Texture()
    const list = [1, { two: 2 }]
    const got: unknown[] = []
    engine.registerExecutor('custom:make', () => new Map<string, unknown>([['tex', tex], ['list', list]]))
    engine.registerExecutor('custom:take', (ctx: ExecutionContext) => {
      got.push(ctx.inputs.get('tex'), ctx.inputs.get('list'))
      return new Map()
    })
    // Coalesce (Rust) passes each on.
    engine.updateGraph(
      [node('mk', 'custom:make'), node('c1', 'coalesce'), node('c2', 'coalesce'), node('tk', 'custom:take')],
      [edge('mk', 'tex', 'c1', 'a'), edge('mk', 'list', 'c2', 'a'), edge('c1', 'result', 'tk', 'tex'), edge('c2', 'result', 'tk', 'list')],
    )
    for (let i = 0; i < 3; i++) await engine.executeFrame()
    expect(got).toHaveLength(6)
    for (let i = 0; i < 6; i += 2) {
      expect(got[i]).toBe(tex)
      expect(got[i + 1]).toBe(list)
    }
    expect(engine.getOutputValue('c1', 'result')).toBe(tex)
  })

  it('takes the page\'s overrides, and gives the page its own nodes\' button presses', async () => {
    engine.updateGraph([node('a', 'constant', { value: 1 }), node('tl', 'timeline')], [])
    await engine.executeFrame()
    expect(engine.getOutputValue('a', 'value')).toBe(1)
    setOverride('a', 'value', 7)
    await engine.executeFrame()
    expect(engine.getOutputValue('a', 'value')).toBe(7)
    clearAllOverrides()
    await engine.executeFrame()
    expect(engine.getOutputValue('a', 'value')).toBe(1)
    // Timeline's Stop and Restart buttons (Rust): pressed on the page, taken by the core's node.
    press('tl', 'stop')
    await engine.executeFrame()
    expect(engine.getOutputValue('tl', 'playing')).toBe(false)
    press('tl', 'restart')
    await engine.executeFrame()
    expect(engine.getOutputValue('tl', 'playing')).toBe(true)
  })

  it('mirrors what its own nodes do to overrides (Scene Morph) and drops them with the node', async () => {
    // A page node sets an override on a Rust node; the Rust node sees it the same frame.
    useNodesStore().register(def('custom:knob', [], []))
    engine.registerExecutor('custom:knob', () => {
      setOverride('a', 'value', 42)
      return new Map()
    })
    engine.updateGraph([node('k', 'custom:knob'), node('a', 'constant', { value: 1 })], [])
    await engine.executeFrame()
    expect(engine.getOutputValue('a', 'value')).toBe(42)
    expect(getOverrides('a')?.get('value')).toBe(42)
  })

  it('shows a page node\'s throw and soft error as the TypeScript engine does', async () => {
    const store = useNodesStore()
    store.register(def('custom:boom', [], [{ id: 'v', type: 'number', label: 'V' }]))
    store.register(def('custom:soft', [], [{ id: 'error', type: 'string', label: 'E' }]))
    engine.registerExecutor('custom:boom', () => {
      throw new Error('no luck')
    })
    engine.registerExecutor('custom:soft', () => new Map([['error', 'not loaded']]))
    engine.updateGraph([node('b', 'custom:boom'), node('s', 'custom:soft'), node('j', 'json-parse', { path: '' }), node('t', 'constant')], [])
    await engine.executeFrame()
    const runtime = useRuntimeStore()
    expect(runtime.nodeMetrics.get('b')?.lastError).toBe('no luck')
    expect(runtime.errors.some((e) => e.nodeId === 'b' && e.message === 'no luck')).toBe(true)
    expect(runtime.nodeMetrics.get('s')?.lastError).toBe('not loaded')
    expect(runtime.nodeMetrics.get('t')?.lastError ?? null).toBeNull()
  })

  it('serves a deferred page node\'s last outputs until its result lands, then passes it on', async () => {
    const store = useNodesStore()
    store.register(def('custom:slow', [], [{ id: 'v', type: 'number', label: 'V' }]))
    store.register(def('custom:rec', [{ id: 'v', type: 'any', label: 'V' }], []))
    let resolve: (m: Map<string, unknown>) => void = () => {}
    let calls = 0
    engine.registerExecutor('custom:slow', () => {
      calls++
      return new Promise<Map<string, unknown>>((r) => { resolve = r })
    }, { deferred: true })
    const seen: unknown[] = []
    engine.registerExecutor('custom:rec', (ctx: ExecutionContext) => {
      seen.push(ctx.inputs.get('v'))
      return new Map()
    })
    // Through Coalesce (Rust): the core has the late result too.
    engine.updateGraph([node('sl', 'custom:slow'), node('c', 'coalesce'), node('r', 'custom:rec')], [edge('sl', 'v', 'c', 'a'), edge('c', 'result', 'r', 'v')])
    await engine.executeFrame()
    await engine.executeFrame()
    expect(calls).toBe(1)
    resolve(new Map([['v', 5]]))
    for (let i = 0; i < 4; i++) await Promise.resolve()
    expect(engine.getOutputValue('sl', 'v')).toBe(5)
    await engine.executeFrame()
    // Coalesce of nothing is null, as in TypeScript.
    expect(seen).toEqual([null, null, 5])
    expect(calls).toBe(2)
  })

  it('gives a custom node its definition\'s defaults', async () => {
    useNodesStore().register(def('custom:tuned', [], [{ id: 'v', type: 'number', label: 'V' }], [{ id: 'gain', type: 'number', label: 'Gain', default: 3 }]))
    const gains: unknown[] = []
    engine.registerExecutor('custom:tuned', (ctx: ExecutionContext) => {
      gains.push(ctx.controls.get('gain'))
      return new Map([['v', 1]])
    })
    engine.updateGraph([node('t', 'custom:tuned'), node('u', 'custom:tuned', { gain: 9 })], [])
    await engine.executeFrame()
    expect(gains).toEqual([3, 9])
  })

  it('takes an edited custom definition from the next edit on', async () => {
    const store = useNodesStore()
    const tuned = (gain: number) => def('custom:edited', [], [{ id: 'v', type: 'number', label: 'V' }], [{ id: 'gain', type: 'number', label: 'Gain', default: gain }])
    store.register(tuned(3))
    const gains: unknown[] = []
    engine.registerExecutor('custom:edited', (ctx: ExecutionContext) => {
      gains.push(ctx.controls.get('gain'))
      return new Map([['v', 1]])
    })
    const nodes = [node('t', 'custom:edited')]
    engine.updateGraph(nodes, [])
    await engine.executeFrame()
    store.register(tuned(5))
    engine.updateGraph(nodes, [])
    await engine.executeFrame()
    expect(gains).toEqual([3, 5])
  })

  it('loads an edit, not a drag', async () => {
    const mod = (await loadCore(fs.readFileSync(WASM))) as CoreModule
    const load = vi.spyOn(mod.Core.prototype as unknown as { load(file: string): void }, 'load')
    try {
      const a = node('a', 'constant', { value: 1 })
      engine.updateGraph([a], [])
      const loads = load.mock.calls.length
      engine.updateGraph([{ ...a, position: { x: 40, y: 90 } } as Node], [])
      expect(load.mock.calls.length).toBe(loads)
      engine.updateGraph([node('a', 'constant', { value: 2 })], [])
      expect(load.mock.calls.length).toBe(loads + 1)
      await engine.executeFrame()
      expect(engine.getOutputValue('a', 'value')).toBe(2)
    } finally {
      load.mockRestore()
    }
  })

  it('lets go of a page object nothing it holds has, and keeps one still on a wire', async () => {
    const mod = (await loadCore(fs.readFileSync(WASM))) as CoreModule
    const store = useNodesStore()
    store.register(def('custom:fresh', [], [{ id: 'img', type: 'any', label: 'I' }, { id: 'tex', type: 'any', label: 'T' }]))
    store.register(def('custom:look', [{ id: 'tex', type: 'any', label: 'T' }], []))
    const tex = new Texture()
    // A new object every frame (an ImageData read back each frame), and the same one.
    engine.registerExecutor('custom:fresh', () => new Map<string, unknown>([['img', new Texture()], ['tex', tex]]))
    const got: unknown[] = []
    engine.registerExecutor('custom:look', (ctx: ExecutionContext) => {
      got.push(ctx.inputs.get('tex'))
      return new Map()
    })
    engine.updateGraph(
      [node('f', 'custom:fresh'), node('c', 'coalesce'), node('c2', 'coalesce'), node('l', 'custom:look')],
      [edge('f', 'img', 'c', 'a'), edge('f', 'tex', 'c2', 'a'), edge('c2', 'result', 'l', 'tex')],
    )
    for (let i = 0; i < 200; i++) await engine.executeFrame()
    const [, handles] = mod.Core.kept()
    expect(handles).toBeLessThanOrEqual(5)
    expect(got).toHaveLength(200)
    expect(got.every((t) => t === tex)).toBe(true)
    expect(engine.getOutputValue('c', 'result')).toBeInstanceOf(Texture)
  })

  it('runs on the TypeScript engine from the frame the core fails', async () => {
    for (const [type, fn] of Object.entries(builtinExecutors)) engine.registerExecutor(type, fn)
    engine.updateGraph([node('a', 'constant', { value: 4 }), node('m', 'multiply')], [edge('a', 'value', 'm', 'a'), edge('a', 'value', 'm', 'b')])
    await engine.executeFrame()
    expect(engine.getOutputValue('m', 'result')).toBe(16)
    // The status bar says which engine runs.
    expect(engineInUse.value).toBe('rust')
    expect(coreTypes.value.size).toBe(engine.nativeTypes.size)
    // As a panic leaves it: a trap, then every call refused.
    const core = (engine as unknown as { core: { begin(): void } }).core
    core.begin = () => {
      throw new WebAssembly.RuntimeError('unreachable')
    }
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await engine.executeFrame()
      expect(engine.usingCore).toBe(false)
      expect(engineInUse.value).toBe('ts')
      expect(error).toHaveBeenCalledWith(expect.stringContaining('running on the TypeScript engine'), expect.any(WebAssembly.RuntimeError))
      await engine.executeFrame()
      expect(engine.getOutputValue('m', 'result')).toBe(16)
      // No new core from that module, even stopped.
      engine.updateGraph([node('a', 'constant', { value: 5 })], [])
      expect(engine.usingCore).toBe(false)
    } finally {
      error.mockRestore()
    }
  })

  it('keeps a page node\'s list itself while it waits on a wire of the core\'s, unread', async () => {
    const store = useNodesStore()
    store.register(def('custom:once', [], [{ id: 'list', type: 'array', label: 'L' }, { id: 'go', type: 'boolean', label: 'G' }]))
    store.register(def('custom:see', [{ id: 'v', type: 'any', label: 'V' }], []))
    const list = [1, 2, 3]
    const seen: unknown[] = []
    let frame = 0
    // Given for one frame, held by the gate, and only wired on to a page node long after.
    engine.registerExecutor('custom:once', () => new Map<string, unknown>([['list', ++frame === 1 ? list : [9]], ['go', frame === 1]]))
    engine.registerExecutor('custom:see', (ctx: ExecutionContext) => { seen.push(ctx.inputs.get('v')); return new Map() })
    const nodes = [node('o', 'custom:once'), node('g', 'gate', { whenClosed: 'hold' }), node('s', 'custom:see')]
    const into = [edge('o', 'list', 'g', 'value'), edge('o', 'go', 'g', 'gate')]
    engine.updateGraph(nodes, into)
    for (let i = 0; i < 10; i++) await engine.executeFrame()
    engine.updateGraph(nodes, [...into, edge('g', useNodesStore().getDefinition('gate')!.outputs[0].id, 's', 'v')])
    await engine.executeFrame()
    expect(seen.at(-1)).toBe(list)
  })

  it('runs a type in TypeScript that it has in Rust, when asked, from the next Play', async () => {
    let calls = 0
    engine.registerExecutor('add', (ctx: ExecutionContext) => {
      calls++
      return new Map([['result', ctx.num('a', 0) + ctx.num('b', 0)]])
    })
    engine.updateGraph([node('a', 'constant', { value: 3 }), node('p', 'add'), node('m', 'multiply', { b: 2 })], [edge('a', 'value', 'p', 'a'), edge('p', 'result', 'm', 'a'), edge('p', 'result', 'm', 'b')])
    await engine.executeFrame()
    expect([calls, engine.getOutputValue('m', 'result')]).toEqual([0, 9])
    try {
      runInTypeScript('add', true)
      engine.start()
      await engine.executeFrame()
      expect(calls).toBeGreaterThan(0)
      expect(engine.usingCore).toBe(true)
      expect(engine.getOutputValue('m', 'result')).toBe(9)
      engine.stop()
      expect(useRuntimeStore().nodeMetrics.get('m')?.outputValues).toEqual({ result: 9 }) // still shown
    } finally {
      runInTypeScript('add', false)
    }
    const before = calls
    engine.start()
    await engine.executeFrame()
    expect(calls).toBe(before)
  })

  it('is the TypeScript engine while there is no core', async () => {
    engine.dispose()
    const plain = new HybridEngine(async () => null)
    expect(await plain.ready).toBe(false)
    expect(engineInUse.value).toBe('ts')
    plain.updateGraph([node('a', 'constant', { value: 4 })], [])
    plain.registerExecutor('constant', (ctx: ExecutionContext) => new Map([['value', ctx.controls.get('value')]]))
    await plain.executeFrame()
    expect(plain.usingCore).toBe(false)
    expect(plain.getOutputValue('a', 'value')).toBe(4)
    vi.restoreAllMocks()
  })
})

describe('the engine a page asks for', () => {
  afterEach(() => {
    localStorage.clear()
    history.replaceState(null, '', '/')
  })

  it('is the Rust core unless the TypeScript engine was chosen, and keeps the choice', () => {
    expect(rustCoreChosen()).toBe(true)
    history.replaceState(null, '', '/?engine=ts')
    expect(rustCoreChosen()).toBe(false)
    // The Control Panel's address, and a reload of it, have no query.
    history.replaceState(null, '', '/controls')
    expect(rustCoreChosen()).toBe(false)
    history.replaceState(null, '', '/?engine=rust')
    expect(rustCoreChosen()).toBe(true)
    history.replaceState(null, '', '/controls')
    expect(rustCoreChosen()).toBe(true)
  })
})
