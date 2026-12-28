/**
 * Subflow runtime (SUBFLOW_RUNTIME_2026-11.md §5): instances are expanded into their internal
 * nodes when the graph changes (`engine/expandGraph.ts`), with ids `${instance}/${internal}`, and run
 * through the normal engine loop.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { Node, Edge } from '@vue-flow/core'
import { ExecutionEngine } from '@/engine/ExecutionEngine'
import { engineApp } from '@/stores/engineApp'
import { builtinExecutors } from '../../helpers/builtins'
import { collectedLifecycles } from '@/engine/nodeState'
import { smoothState } from '@latch/engine-ts/nodes/math/smooth'
import { CODE_DISABLED_MESSAGE } from '@latch/engine-ts/executors/code'
import { expandGraph, type SubflowSource } from '@/engine/expandGraph'
import { useRuntimeStore } from '@/stores/runtime'
import { risingEdge } from '@/engine/trigger'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const node = (id: string, nodeType: string, data: Record<string, unknown> = {}): Node =>
  ({ id, type: 'custom', position: { x: 0, y: 0 }, data: { nodeType, ...data } }) as unknown as Node
const edge = (source: string, sourceHandle: string, target: string, targetHandle: string): Edge =>
  ({ id: `${source}.${sourceHandle}-${target}.${targetHandle}`, source, sourceHandle, target, targetHandle }) as unknown as Edge

/** A subflow: in → [inner nodes] → out, with one input port `x` and one output port `y`. */
function subflow(id: string, inner: Node[], innerEdges: Edge[]): SubflowSource {
  return {
    id,
    nodes: [node('in', 'subflow-input', { portId: 'x' }), ...inner, node('out', 'subflow-output', { portId: 'y' })],
    edges: innerEdges,
    subflowInputs: [{ id: 'x', nodeId: 'in' }],
    subflowOutputs: [{ id: 'y', nodeId: 'out' }],
  }
}

/** Adds 1: in → add(b = 1) → out. */
const plusOne = () => subflow('plus-one', [node('add', 'add', { b: 1 })], [edge('in', 'value', 'add', 'a'), edge('add', 'result', 'out', 'value')])
/** Smooths: in → smooth → out (stateful). */
const smoother = () => subflow('smoother', [node('sm', 'smooth', { factor: 0.5 })], [edge('in', 'value', 'sm', 'value'), edge('sm', 'result', 'out', 'value')])

let flows: Record<string, SubflowSource>
let engine: ExecutionEngine
let clock = 0

function makeEngine(): ExecutionEngine {
  const e = new ExecutionEngine(engineApp())
  for (const [type, fn] of Object.entries(builtinExecutors)) e.registerExecutor(type, fn)
  e.registerLifecycles(collectedLifecycles())
  e.setSubflowResolver((id) => flows[id])
  return e
}

async function frames(n = 1): Promise<void> {
  for (let i = 0; i < n; i++) {
    clock += 16
    await engine.executeFrame()
  }
}

beforeEach(() => {
  setActivePinia(createPinia())
  flows = { 'plus-one': plusOne(), smoother: smoother() }
  clock = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  engine = makeEngine()
})
afterEach(() => {
  engine.stop()
  vi.restoreAllMocks()
})

describe('subflow runtime', () => {
  it('runs an instance through real edges: 5 → [+1] → 6', async () => {
    engine.updateGraph(
      [node('c', 'constant', { value: 5 }), node('I', 'subflow', { subflowId: 'plus-one' }), node('d', 'add', { b: 10 })],
      [edge('c', 'value', 'I', 'x'), edge('I', 'y', 'd', 'a')],
    )
    await frames(1)
    expect(engine.getNodeOutputs('d')?.get('result')).toBe(16)
    expect(engine.getNodeOutputs('I/add')?.get('result')).toBe(6)
    // The visible instance shows its outputs (folded back from the internal output node).
    expect(engine.getNodeOutputs('I')?.get('y')).toBe(6)
    expect(useRuntimeStore().getNodeMetrics('I')?.outputValues?.y).toBe(6)
  })

  it("shows the first error inside an instance on the instance, named by the inner node, and clears it", async () => {
    flows.broken = subflow('broken', [node('S', 'subflow', { subflowId: 'gone' })], [edge('S', 'y', 'out', 'value')])
    engine.updateGraph([node('I', 'subflow', { subflowId: 'broken' })], [])
    await frames(1)
    const shown = String(useRuntimeStore().getNodeMetrics('I')?.lastError)
    expect(shown).toMatch(/not found/)
    expect(shown).toMatch(/^[^:]+: /) // "<inner node>: <its error>"
    flows.broken = plusOne()
    engine.updateGraph([node('I', 'subflow', { subflowId: 'broken' })], [])
    await frames(1)
    expect(useRuntimeStore().getNodeMetrics('I')?.lastError ?? null).toBeNull()
  })

  it('an unwired input lets the inner node use its own control (or the default value)', async () => {
    engine.updateGraph([node('I', 'subflow', { subflowId: 'plus-one' })], [])
    await frames(1)
    expect(engine.getNodeOutputs('I')?.get('y')).toBe(1) // add's own a (0) + 1
    flows['plus-one'].nodes[0] = node('in', 'subflow-input', { portId: 'x', portType: 'number', defaultValue: '41' })
    engine.updateGraph([node('I', 'subflow', { subflowId: 'plus-one' })], [])
    await frames(1)
    expect(engine.getNodeOutputs('I')?.get('y')).toBe(42)
  })

  it('each instance has its own value for an unwired port: wire, then the instance, then the Default', async () => {
    flows['plus-one'].nodes[0] = node('in', 'subflow-input', { portId: 'x', portType: 'number', defaultValue: '41' })
    flows['plus-one'].subflowInputs = [{ id: 'x', nodeId: 'in', type: 'number' } as never]
    engine.updateGraph(
      [
        node('I1', 'subflow', { subflowId: 'plus-one', x: 9 }), // its own value
        node('I2', 'subflow', { subflowId: 'plus-one' }), // none set: the Default
        node('I3', 'subflow', { subflowId: 'plus-one', x: 9 }), // its own value, but wired
        node('c', 'constant', { value: 100 }),
      ],
      [edge('c', 'value', 'I3', 'x')],
    )
    await frames(1)
    expect(engine.getNodeOutputs('I1')?.get('y')).toBe(10)
    expect(engine.getNodeOutputs('I2')?.get('y')).toBe(42)
    expect(engine.getNodeOutputs('I3')?.get('y')).toBe(101) // the wire wins
    // Changing the value re-expands (the editor's graph watch) and takes effect.
    engine.updateGraph([node('I1', 'subflow', { subflowId: 'plus-one', x: 20 })], [])
    await frames(1)
    expect(engine.getNodeOutputs('I1')?.get('y')).toBe(21)
  })

  it('a value left from when the port had another type isn\'t used (no control shows it)', () => {
    const typed = (type: string): SubflowSource => ({ ...flows['plus-one'], subflowInputs: [{ id: 'x', nodeId: 'in', type } as never] })
    const run = (type: string) => expandGraph([node('I', 'subflow', { subflowId: 's', x: 5 })], [], () => typed(type)).nodes.find((n) => n.id === 'I/in')?.data?._instanceValue
    expect(run('number')).toBe(5)
    expect(run('texture')).toBeUndefined()
    expect(run('trigger')).toBeUndefined()
    expect(run('any')).toBeUndefined()
  })

  it('instance values reach every Replicator copy and nested instances keep theirs', () => {
    flows['plus-one'].subflowInputs = [{ id: 'x', nodeId: 'in', type: 'number' } as never]
    const rep = expandGraph([node('R', 'replicator', { subflowId: 'plus-one', count: 3, x: 7 })], [], (id) => flows[id])
    const copies = rep.nodes.filter((n) => n.data?.nodeType === 'subflow-input')
    expect(copies).toHaveLength(3)
    expect(copies.every((n) => n.data?._instanceValue === 7)).toBe(true)
    // A subflow holding an instance with its own value: that value stays with the inner instance.
    flows.outer = subflow('outer', [node('A', 'subflow', { subflowId: 'plus-one', x: 3 })], [edge('A', 'y', 'out', 'value')])
    flows.outer.subflowInputs = [{ id: 'x', nodeId: 'in', type: 'number' } as never]
    const nested = expandGraph([node('O', 'subflow', { subflowId: 'outer' })], [], (id) => flows[id])
    expect(nested.nodes.find((n) => n.id === 'O/A/in')?.data?._instanceValue).toBe(3)
    expect(nested.nodes.find((n) => n.id === 'O/in')?.data?._instanceValue).toBeUndefined()
  })

  it('two instances of a stateful subflow keep separate state', async () => {
    engine.updateGraph(
      [node('a', 'constant', { value: 10 }), node('b', 'constant', { value: 100 }), node('I1', 'subflow', { subflowId: 'smoother' }), node('I2', 'subflow', { subflowId: 'smoother' })],
      [edge('a', 'value', 'I1', 'x'), edge('b', 'value', 'I2', 'x')],
    )
    await frames(3)
    expect(smoothState.has('I1/sm') && smoothState.has('I2/sm')).toBe(true)
    const y1 = engine.getNodeOutputs('I1')?.get('y') as number
    const y2 = engine.getNodeOutputs('I2')?.get('y') as number
    expect(y1).toBeGreaterThan(0)
    expect(y2).toBeCloseTo(y1 * 10, 6) // same smoothing, each toward its own target
  })

  it('nests: an instance inside a subflow inside a flow', async () => {
    flows.twice = subflow('twice', [node('A', 'subflow', { subflowId: 'plus-one' }), node('B', 'subflow', { subflowId: 'plus-one' })], [
      edge('in', 'value', 'A', 'x'), edge('A', 'y', 'B', 'x'), edge('B', 'y', 'out', 'value'),
    ])
    engine.updateGraph([node('c', 'constant', { value: 1 }), node('I', 'subflow', { subflowId: 'twice' })], [edge('c', 'value', 'I', 'x')])
    await frames(1)
    expect(engine.getNodeOutputs('I/B/add')?.get('result')).toBe(3)
    expect(engine.getNodeOutputs('I')?.get('y')).toBe(3)
  })

  it('an async (deferred) node inside an instance resolves', async () => {
    engine.registerExecutor('slow-double', async (ctx) => new Map([['result', ((ctx.inputs.get('value') as number) ?? 0) * 2]]), { deferred: true })
    flows.slow = subflow('slow', [node('s', 'slow-double')], [edge('in', 'value', 's', 'value'), edge('s', 'result', 'out', 'value')])
    engine.updateGraph([node('c', 'constant', { value: 21 }), node('I', 'subflow', { subflowId: 'slow' })], [edge('c', 'value', 'I', 'x')])
    for (let i = 0; i < 4; i++) {
      await frames(1)
      await new Promise((r) => setTimeout(r, 0))
    }
    expect(engine.getNodeOutputs('I')?.get('y')).toBe(42)
  })

  it("deleting an instance drops its nodes' state; Stop drops everything", async () => {
    const graph = (both: boolean) => [
      node('a', 'constant', { value: 1 }),
      node('I1', 'subflow', { subflowId: 'smoother' }),
      ...(both ? [node('I2', 'subflow', { subflowId: 'smoother' })] : []),
    ]
    engine.updateGraph(graph(true), [edge('a', 'value', 'I1', 'x')])
    await frames(2)
    expect(smoothState.has('I2/sm')).toBe(true)
    engine.updateGraph(graph(false), [edge('a', 'value', 'I1', 'x')])
    expect(smoothState.has('I2/sm')).toBe(false)
    expect(smoothState.has('I1/sm')).toBe(true) // the qualified id of a live instance survives GC
    engine.stop()
    expect(smoothState.has('I1/sm')).toBe(false)
  })

  it('a subflow that contains itself (or a missing one) is an error on the instance, not a stack overflow', async () => {
    flows.loop = subflow('loop', [node('again', 'subflow', { subflowId: 'loop' })], [])
    engine.updateGraph([node('I', 'subflow', { subflowId: 'loop' }), node('M', 'subflow', { subflowId: 'nowhere' })], [])
    await frames(1)
    expect(String(engine.getNodeOutputs('I/again')?.get('_error'))).toMatch(/contain itself/)
    expect(String(engine.getNodeOutputs('M')?.get('_error'))).toMatch(/not found/)
    // And it shows on the visible instance.
    expect(String(useRuntimeStore().getNodeMetrics('I')?.lastError)).toMatch(/contain itself/)
  })

  it('a code node inside a subflow, disabled by the import trust prompt, stays disabled', async () => {
    flows.code = subflow('code', [node('fn', 'function', { code: 'return { result: 1 }', _codeDisabled: true })], [edge('fn', 'result', 'out', 'value')])
    engine.updateGraph([node('I', 'subflow', { subflowId: 'code' })], [])
    await frames(1)
    expect(engine.getNodeOutputs('I/fn')?.get('error')).toBe(CODE_DISABLED_MESSAGE)
    expect(String(useRuntimeStore().getNodeMetrics('I')?.lastError)).toContain(CODE_DISABLED_MESSAGE)
  })

  it("keeps the instance's shown values through a graph edit with no frame after it (paused)", async () => {
    const nodes = [node('c', 'constant', { value: 5 }), node('I', 'subflow', { subflowId: 'plus-one' }), node('x', 'constant')]
    engine.updateGraph(nodes, [edge('c', 'value', 'I', 'x')])
    await frames(1)
    engine.updateGraph(nodes.slice(0, 2), [edge('c', 'value', 'I', 'x')]) // delete x: GC runs
    expect(useRuntimeStore().getNodeMetrics('I')?.outputValues?.y).toBe(6)
  })

  it('drops a wire to a port the subflow no longer has', async () => {
    engine.updateGraph([node('c', 'constant', { value: 5 }), node('I', 'subflow', { subflowId: 'plus-one' })], [edge('c', 'value', 'I', 'gone')])
    await frames(1)
    expect(engine.getNodeOutputs('I')?.get('y')).toBe(1)
  })
})

describe('expandGraph', () => {
  const resolve = (id: string) => ({ 'plus-one': plusOne() } as Record<string, SubflowSource>)[id]

  it('leaves a graph without instances untouched (same arrays)', () => {
    const nodes = [node('c', 'constant')]
    const edges: Edge[] = []
    const x = expandGraph(nodes, edges, resolve)
    expect(x.nodes).toBe(nodes)
    expect(x.edges).toBe(edges)
  })

  it('is idempotent and composes with an id prefix (the golden harness)', () => {
    const nodes = [node('p:c', 'constant'), node('p:I', 'subflow', { subflowId: 'plus-one' })]
    const edges = [edge('p:c', 'value', 'p:I', 'x')]
    const a = expandGraph(nodes, edges, resolve)
    const b = expandGraph(nodes, edges, resolve)
    expect(JSON.stringify(a.nodes)).toBe(JSON.stringify(b.nodes))
    expect(a.nodes.map((n) => n.id).sort()).toEqual(['p:I/add', 'p:I/in', 'p:I/out', 'p:c'])
    expect(a.edges.find((e) => e.source === 'p:c')).toMatchObject({ target: 'p:I/in', targetHandle: 'value' })
    expect(a.owner.get('p:I/add')).toBe('p:I')
  })

  it("copies inner node data as it is (the trust prompt's _codeDisabled reaches the expanded node)", () => {
    const flow = subflow('c', [node('fn', 'function', { _codeDisabled: true })], [])
    const x = expandGraph([node('I', 'subflow', { subflowId: 'c' })], [], () => flow)
    expect(x.nodes.find((n) => n.id === 'I/fn')?.data).toEqual({ nodeType: 'function', _codeDisabled: true })
  })
})

describe('instance-qualified ids (SUBFLOW_RUNTIME §3)', () => {
  it('state keyed by a qualified id survives GC while its instance lives (code-node state, rising edges)', async () => {
    flows.count = subflow('count', [node('fn', 'function', { code: "const n = ctx.getState('n', 0) + 1; ctx.setState('n', n); return { result: n }" })], [edge('fn', 'result', 'out', 'value')])
    const nodes = [node('I', 'subflow', { subflowId: 'count' }), node('x', 'constant')]
    engine.updateGraph(nodes, [])
    await frames(2)
    engine.updateGraph(nodes.slice(0, 1), []) // removing x runs GC with I/fn alive
    await frames(1)
    expect(engine.getNodeOutputs('I')?.get('y')).toBe(3)

    expect(risingEdge('I/n', 'go', 1)).toBe(true)
    for (const l of collectedLifecycles()) l.gc(new Set(['I/n']))
    expect(risingEdge('I/n', 'go', 1)).toBe(false) // still remembered as high
  })

  it("no code splits a node id on '/' (only topics, paths and model names)", () => {
    const app = join(__dirname, '../../../src/renderer')
    const kit = join(__dirname, '../../../packages/engine-ts/src')
    const allowed = new Set([
      'components/aiModels/TaskModel.vue', 'components/aiModels/DownloadedModels.vue', 'nodes/timing/chord-detect.ts', 'nodes/audio/sfz-instrument/sfzManager.ts',
      'executors/mqtt.ts', 'executors/clasp/video.ts', 'services/ai/AIInference.ts', 'services/ai/modelInventory.ts', 'services/assets/AssetStorage.ts',
      'utils/renewNodeIds.ts', // splits a Watch entry's `instance/inner` path into its node ids, on purpose
      'registry/characters/live2d/files.ts', // paths of the files in a Live2D model's folder
      'registry/panelTiles.ts', // paths of the PanelTile.vue files
      'nodes/ffmpeg/ffmpeg-frames-to-video.ts', // paths of the images in a zip of frames
      'services/customNodes/linkedFolders.ts', // the path of a node's folder in a linked one
    ])
    const hits: string[] = []
    const walk = (root: string, dir = root) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (relative(root, path) === 'vendor') continue // upstream libraries, copied as they are: they never see a node id
        if (statSync(path).isDirectory()) walk(root, path)
        else if (/\.(ts|vue)$/.test(name) && !name.endsWith('.test.ts') && /\.split\(\s*['"]\/['"]\s*\)/.test(readFileSync(path, 'utf8'))) {
          const rel = relative(root, path)
          if (!allowed.has(rel)) hits.push(rel)
        }
      }
    }
    walk(app)
    walk(kit)
    // A new hit: make sure it doesn't split a node id (subflow nodes run as `instance/inner`), then allow it here.
    expect(hits).toEqual([])
  })
})

