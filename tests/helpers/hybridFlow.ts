/**
 * Small flows on the browser's Rust core with the page's nodes among them (engine/hybrid), for its
 * tests. They need the core built (`npm run build:core`) and are skipped without it (`coreBuilt`).
 */
import fs from 'node:fs'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import type { Edge, Node } from '@vue-flow/core'
import { builtinExecutors } from './builtins'
import { collectedLifecycles } from '@/engine/nodeState'
import { HybridEngine, loadCore } from '@/engine/hybrid'
import { engineApp } from '@/stores/engineApp'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { allNodes } from '@/registry'

const WASM = path.resolve('src/renderer/engine/hybrid/pkg/core_bg.wasm')

export const coreBuilt = fs.existsSync(WASM)
export const readCore = (): ReturnType<typeof loadCore> => loadCore(fs.readFileSync(WASM))

let n = 0
export const node = (id: string, nodeType: string, data: Record<string, unknown> = {}): Node =>
  ({ id, type: 'custom', position: { x: 0, y: 0 }, data: { nodeType, ...data } }) as unknown as Node
export const edge = (source: string, sourceHandle: string, target: string, targetHandle: string): Edge =>
  ({ id: `e${++n}`, source, sourceHandle, target, targetHandle }) as unknown as Edge
export const def = (id: string, inputs: NodeDefinition['inputs'], outputs: NodeDefinition['outputs'], controls: NodeDefinition['controls'] = []): NodeDefinition =>
  ({ id, name: id, version: '1.0.0', category: 'custom', description: '', icon: 'circle', platforms: ['web'], inputs, outputs, controls }) as NodeDefinition

/** An engine as the app has it: on fresh stores that know every node, each one's TypeScript there too, its core loaded. */
export async function hybridEngine(): Promise<HybridEngine> {
  setActivePinia(createPinia())
  const store = useNodesStore()
  for (const d of allNodes) store.register(d)
  const engine = new HybridEngine(engineApp(), readCore)
  for (const [type, executor] of Object.entries(builtinExecutors)) engine.registerExecutor(type, executor)
  engine.registerLifecycles(collectedLifecycles())
  if (!(await engine.ready)) throw new Error('the core did not load')
  return engine
}
