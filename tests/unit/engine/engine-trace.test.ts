/**
 * A frame-by-frame trace of the engine, pinned before it is split into modules (refactor 3.2):
 * which nodes run in which order, what each outputs, and each node's error badge. Graphs: a diamond
 * with a cycle beside it and a node with no executor; a subflow instance; a node that throws; a
 * deferred async node whose result lands a frame later. Time is mocked.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { Node, Edge } from '@vue-flow/core'
import { ExecutionEngine, type NodeExecutorFn } from '@/engine/ExecutionEngine'
import { engineApp } from '@/stores/engineApp'
import { builtinExecutors } from '../../helpers/builtins'
import { collectedLifecycles } from '@/engine/nodeState'
import type { SubflowSource } from '@/engine/expandGraph'
import { useRuntimeStore } from '@/stores/runtime'

const node = (id: string, nodeType: string, data: Record<string, unknown> = {}): Node =>
  ({ id, type: 'custom', position: { x: 0, y: 0 }, data: { nodeType, ...data } }) as unknown as Node
const edge = (source: string, sourceHandle: string, target: string, targetHandle: string): Edge =>
  ({ id: `${source}.${sourceHandle}-${target}.${targetHandle}`, source, sourceHandle, target, targetHandle }) as unknown as Edge

let clock = 0
let order: string[] = []
let engine: ExecutionEngine
let release: (() => void) | null = null

/** Every built-in executor, wrapped to log which node ran; plus three test types. */
function makeEngine(subflows: Record<string, SubflowSource> = {}): ExecutionEngine {
  const e = new ExecutionEngine(engineApp())
  const logged = (fn: NodeExecutorFn): NodeExecutorFn => (ctx) => { order.push(ctx.nodeId); return fn(ctx) }
  for (const [type, fn] of Object.entries(builtinExecutors)) e.registerExecutor(type, logged(fn))
  e.registerExecutor('zz-throws', logged(() => { throw new Error('boom') }))
  e.registerExecutor('zz-slow', logged(async (ctx) => {
    await new Promise<void>((r) => { release = r })
    return new Map([['value', (ctx.inputs.get('value') as number ?? 0) * 10]])
  }), { deferred: true })
  e.registerLifecycles(collectedLifecycles())
  e.setSubflowResolver((id) => subflows[id])
  return e
}

const round = (v: unknown): unknown =>
  typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v === undefined ? null : typeof v === 'object' && v !== null && !Array.isArray(v) ? `[${v.constructor?.name}]` : v

/** Run `n` frames; per frame: the nodes that ran, in order, then outputs and badges of `ids`. */
async function trace(n: number, ids: string[]) {
  const out = []
  for (let i = 0; i < n; i++) {
    order = []
    clock += 16
    await engine.executeFrame()
    const outputs: Record<string, Record<string, unknown>> = {}
    for (const id of ids) {
      const o = engine.getNodeOutputs(id)
      if (o) outputs[id] = Object.fromEntries([...o].map(([k, v]) => [k, round(v)]))
    }
    const badges = Object.fromEntries(ids.map((id) => [id, useRuntimeStore().getNodeMetrics(id)?.lastError ?? null]).filter(([, e]) => e))
    out.push({ ran: order, outputs, badges })
  }
  return out
}

beforeEach(() => {
  setActivePinia(createPinia())
  clock = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  release = null
})
afterEach(() => {
  engine?.stop()
  vi.restoreAllMocks()
})

describe('engine trace', () => {
  it('a diamond, a cycle beside it, and a node with no executor', async () => {
    engine = makeEngine()
    const nodes = [
      node('k', 'constant', { value: 3 }),
      node('l', 'add', { b: 1 }),
      node('r', 'multiply', { b: 2 }),
      node('j', 'add'),
      node('c1', 'add', { b: 1 }),
      node('c2', 'add', { b: 1 }),
      node('x', 'zz-no-executor'),
    ]
    const edges = [
      edge('k', 'value', 'l', 'a'), edge('k', 'value', 'r', 'a'),
      edge('l', 'result', 'j', 'a'), edge('r', 'result', 'j', 'b'),
      edge('c1', 'result', 'c2', 'a'), edge('c2', 'result', 'c1', 'a'),
      edge('j', 'result', 'x', 'value'),
    ]
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    engine.updateGraph(nodes, edges)
    expect(await trace(2, nodes.map((n) => n.id))).toMatchSnapshot()
  })

  it('a subflow instance: its inner nodes run in place, its output reads the inner result', async () => {
    const sub: SubflowSource = {
      id: 'S',
      nodes: [node('in', 'subflow-input', { portId: 'x' }), node('add', 'add', { b: 100 }), node('out', 'subflow-output', { portId: 'y' })],
      edges: [edge('in', 'value', 'add', 'a'), edge('add', 'result', 'out', 'value')],
      subflowInputs: [{ id: 'x', nodeId: 'in' }],
      subflowOutputs: [{ id: 'y', nodeId: 'out' }],
    } as SubflowSource
    engine = makeEngine({ S: sub })
    const nodes = [node('k', 'constant', { value: 5 }), node('I', 'subflow', { subflowId: 'S' }), node('after', 'add', { b: 1 })]
    engine.updateGraph(nodes, [edge('k', 'value', 'I', 'x'), edge('I', 'y', 'after', 'a')])
    expect(await trace(2, ['k', 'I', 'I/in', 'I/add', 'I/out', 'after'])).toMatchSnapshot()
  })

  it('a node that throws: its badge, and the nodes after it', async () => {
    engine = makeEngine()
    const nodes = [node('k', 'constant', { value: 1 }), node('t', 'zz-throws'), node('after', 'add', { b: 1 })]
    vi.spyOn(console, 'error').mockImplementation(() => {})
    engine.updateGraph(nodes, [edge('k', 'value', 't', 'value'), edge('t', 'value', 'after', 'a')])
    expect(await trace(2, nodes.map((n) => n.id))).toMatchSnapshot()
  })

  it('a deferred node: the frame goes on, its result lands on a later frame', async () => {
    engine = makeEngine()
    const nodes = [node('k', 'constant', { value: 4 }), node('s', 'zz-slow'), node('after', 'add', { b: 1 })]
    engine.updateGraph(nodes, [edge('k', 'value', 's', 'value'), edge('s', 'value', 'after', 'a')])
    const first = await trace(2, nodes.map((n) => n.id))
    release?.()
    await Promise.resolve(); await Promise.resolve()
    const after = await trace(2, nodes.map((n) => n.id))
    expect({ first, after }).toMatchSnapshot()
  })
})
