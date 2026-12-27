/** The Thermal Photo Booth example's countdown, run through the engine (its pictures left out). */
import { it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { allNodes } from '@/registry'
import { ExecutionEngine } from '@/engine/ExecutionEngine'
import { engineApp } from '@/stores/engineApp'
import { builtinExecutors } from '../../helpers/builtins'
import { collectedLifecycles } from '@/engine/nodeState'
import { flowSnippets } from '@/data/flow-snippets'

beforeEach(() => {
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
})
it('Thermal Photo Booth: a press counts down 3, 2, 1, takes one photo at 3 s, then asks again', async () => {
  const flows = useFlowsStore()
  flows.setActiveFlow(flows.createFlow('B').id)
  const sn = flowSnippets.find((s) => s.id === 'thermal-photo-booth')!
  const nodes = sn.nodes.filter((n) => !['webcam', 'thermal-printer', 'snapshot', 'text-overlay', 'color-correction', 'main-output'].includes(n.type))
  const keep = new Set(nodes.map((n) => n.id))
  const { idMap } = flows.insertSubgraph(nodes.map((n) => ({ id: n.id, nodeType: n.type, position: n.position, data: n.data })), sn.edges.filter((e) => keep.has(e.source) && keep.has(e.target)).map((e) => ({ ...e })))
  const e = new ExecutionEngine(engineApp())
  for (const [type, fn] of Object.entries(builtinExecutors)) e.registerExecutor(type, fn)
  e.registerLifecycles(collectedLifecycles())
  const out = (id: string) => (e as unknown as { nodeOutputs: Map<string, Map<string, unknown>> }).nodeOutputs.get(idMap[id])
  let nowMs = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => nowMs)
  const smiles: number[] = []
  const screen: string[] = []
  let pressed = -1
  // Uneven, slow frames, like a busy editor (20 fps with hiccups): a pulse must survive them.
  const steps = [48, 52, 150, 45, 90, 48]
  for (let f = 0; f < 200; f++) {
    if (f === 5) { flows.updateNodeData(idMap['sn-10'], { value: true }); pressed = nowMs }
    if (f === 7) flows.updateNodeData(idMap['sn-10'], { value: false })
    e.updateGraph(flows.activeFlow!.nodes, flows.activeFlow!.edges)
    nowMs += steps[f % steps.length]
    await e.executeFrame()
    if (out('sn-15')?.get('rising')) smiles.push(nowMs - pressed)
    const s = `${out('sn-24')?.get('result')}|${out('sn-25')?.get('result')}`
    if (screen[screen.length - 1] !== s) screen.push(s)
  }
  expect(smiles).toHaveLength(1) // the photo, once
  expect(smiles[0]).toBeGreaterThanOrEqual(3000)
  expect(smiles[0]).toBeLessThan(3300)
  expect(screen).toEqual([' |PRESS SPACE FOR A PHOTO', '3| ', '2| ', '1| ', ' |PRINTING…', ' |PRESS SPACE FOR A PHOTO'])
})
