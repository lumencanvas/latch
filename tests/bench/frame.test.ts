/**
 * `npm run bench`: what a frame costs on each engine, in ms. Not a test of anything (the numbers
 * are this machine's): it says what a change did. The flow is `time` into lanes of
 * trig → map-range → smooth → add; "1 in 4 page" has the page run each lane's smooth. With
 * "shown", twenty nodes' outputs are watched as cards showing values watch them.
 */
import { it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { watchEffect } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import type { Node, Edge } from '@vue-flow/core'
import { ExecutionEngine, type ExecutionContext } from '@/engine/ExecutionEngine'
import { engineApp } from '@/stores/engineApp'
import { HybridEngine, loadCore } from '@/engine/hybrid'
import { builtinExecutors } from '../helpers/builtins'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { useRuntimeStore } from '@/stores/runtime'
import { allNodes } from '@/registry'

const WASM = path.resolve('src/renderer/engine/hybrid/pkg/core_bg.wasm')
const SMOOTH = { id: 'custom:smooth', name: 'smooth', version: '1.0.0', category: 'custom', description: '', icon: 'circle', platforms: ['web'],
  inputs: [{ id: 'value', type: 'number', label: 'V' }], outputs: [{ id: 'result', type: 'number', label: 'R' }], controls: [] } as NodeDefinition

function flow(lanes: number, page: boolean): { nodes: Node[]; edges: Edge[] } {
  const nodes: Node[] = []
  const edges: Edge[] = []
  const node = (id: string, nodeType: string, data = {}) => nodes.push({ id, type: 'custom', position: { x: 0, y: 0 }, data: { nodeType, ...data } } as unknown as Node)
  const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) => edges.push({ id: `e${edges.length}`, source, sourceHandle, target, targetHandle } as unknown as Edge)
  node('t', 'time')
  for (let i = 0; i < lanes; i++) {
    node(`s${i}`, 'trig', { function: 'sin' })
    node(`m${i}`, 'map-range', { inMin: -1, inMax: 1, outMin: 0, outMax: i + 1 })
    node(`f${i}`, page ? 'custom:smooth' : 'smooth', { factor: 0.2 })
    node(`a${i}`, 'add')
    wire('t', 'time', `s${i}`, 'value')
    wire(`s${i}`, 'result', `m${i}`, 'value')
    wire(`m${i}`, 'result', `f${i}`, 'value')
    wire(`f${i}`, 'result', `a${i}`, 'a')
    wire('t', 'frame', `a${i}`, 'b')
  }
  return { nodes, edges }
}

async function frameTime(kind: 'ts' | 'rust', lanes: number, page: boolean, shown: boolean): Promise<number> {
  setActivePinia(createPinia())
  const store = useNodesStore()
  for (const d of [...allNodes, SMOOTH]) store.register(d)
  const engine = kind === 'ts' ? new ExecutionEngine(engineApp()) : new HybridEngine(engineApp(), () => loadCore(fs.readFileSync(WASM)))
  if (engine instanceof HybridEngine && !(await engine.ready)) throw new Error('build the core first: npm run build:core')
  for (const [t, fn] of Object.entries(builtinExecutors)) engine.registerExecutor(t, fn)
  const last = new Map<string, number>()
  engine.registerExecutor('custom:smooth', (ctx: ExecutionContext) => {
    const v = (ctx.inputs.get('value') as number) ?? 0
    const p = last.get(ctx.nodeId) ?? v
    last.set(ctx.nodeId, p + (v - p) * 0.2)
    return new Map([['result', last.get(ctx.nodeId)]])
  })
  const { nodes, edges } = flow(lanes, page)
  engine.updateGraph(nodes, edges)
  const { nodeMetrics } = useRuntimeStore()
  const stops = shown ? nodes.slice(0, 20).map((n) => watchEffect(() => { void nodeMetrics.get(n.id)?.outputValues }, { flush: 'post' })) : []
  for (let i = 0; i < 200; i++) await engine.executeFrame()
  const runs: number[] = []
  const frames = lanes >= 500 ? 40 : 200
  for (let r = 0; r < 7; r++) {
    const t0 = performance.now()
    for (let i = 0; i < frames; i++) await engine.executeFrame()
    runs.push((performance.now() - t0) / frames)
  }
  // It ran, and on the engine asked for.
  if (typeof engine.getOutputValue('a0', 'result') !== 'number') throw new Error(`${kind}: nothing came out`)
  if (engine instanceof HybridEngine && !engine.usingCore) throw new Error('the core gave up')
  for (const stop of stops) stop()
  engine.stop()
  if (engine instanceof HybridEngine) engine.dispose()
  return runs.sort((a, b) => a - b)[3]
}

it('times a frame', { timeout: 600_000 }, async () => {
  const rows: Record<string, Record<string, string>> = {}
  for (const lanes of [5, 50, 500]) {
    for (const [label, page, shown] of [['', false, false], [', 20 shown', false, true], [', 1 in 4 page', true, false]] as const) {
      const ts = await frameTime('ts', lanes, page, shown)
      const rust = await frameTime('rust', lanes, page, shown)
      rows[`${lanes * 4 + 1} nodes${label}`] = { 'TypeScript ms': ts.toFixed(3), 'Rust core ms': rust.toFixed(3), times: (ts / rust).toFixed(1) }
    }
  }
  console.table(rows)
})
