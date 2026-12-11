/**
 * Whole-flow vectors for the native core (N1 of docs/agents/plans/RUST_REWORK_PLAN_2026-12.md §5):
 * each flow in `native/flows/`, and each gallery flow whose node types are all ported, runs through
 * the real ExecutionEngine (every built-in executor, every definition registered) on a mocked
 * clock. Every node's outputs are recorded each frame, with the clock reading, into
 * `<LATCH_VECTORS>/_flows/<name>.json` together with the document that ran. `latch-core`'s engine
 * replays them. Only runs with LATCH_VECTORS=<dir>.
 */
import { describe, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { setActivePinia, createPinia } from 'pinia'
// Components before '@/registry' (circular-init hazard, see nodeRegistry.test.ts).
import '@/registry/components'
import { allNodes } from '@/registry'
import { nodeSpecs } from '@/registry/nodeRegistry'
import { ExecutionEngine } from '@/engine/ExecutionEngine'
import { builtinExecutors } from '@/engine/executors'
import { collectedLifecycles } from '@/engine/nodeState'
import { useNodesStore } from '@/stores/nodes'
import { docToFlowState } from '@/services/flowDoc'
import { flowSnippets } from '@/data/flow-snippets'
import { snippetToDoc } from '@/utils/llmReference'
import { FORMAT_VERSION, type LatchFlowDoc } from '@/services/fileFormat'
import { encodeValue, VECTOR_FORMAT } from '../../helpers/vectorRecorder'

const dir = process.env.LATCH_VECTORS
const recorder = (globalThis as { __latchVectors?: { wants(id: string): boolean } }).__latchVectors

const FRAMES = 120
/** Milliseconds between frames, cycled: steady, uneven, a stall (clamped to 0.25 s) and a repeat. */
const STEPS = [16, 16, 17, 33, 16, 300, 0, 16, 8, 50]

function flowsToRecord(): Array<{ name: string; source: string; doc: LatchFlowDoc }> {
  const out: Array<{ name: string; source: string; doc: LatchFlowDoc }> = []
  const native = path.resolve('native/flows')
  for (const file of fs.readdirSync(native).filter((f) => f.endsWith('.latch')).sort()) {
    out.push({ name: file.replace(/\.latch$/, ''), source: `native/flows/${file}`, doc: JSON.parse(fs.readFileSync(path.join(native, file), 'utf8')) })
  }
  for (const s of flowSnippets) {
    const doc = snippetToDoc(s, FORMAT_VERSION, (t) => nodeSpecs[t]?.version ?? 1)
    if (doc.flow.nodes.length && doc.flow.nodes.every((n) => recorder?.wants(n.type))) {
      out.push({ name: `gallery-${s.id}`, source: `gallery: ${s.id}`, doc })
    }
  }
  return out
}

describe.skipIf(!dir || !recorder)('flow vectors', () => {
  it.each(flowsToRecord())('$name', async ({ name, source, doc }) => {
    setActivePinia(createPinia())
    const store = useNodesStore()
    for (const d of allNodes) store.register(d)
    const { flow, errors } = docToFlowState(doc, (t) => store.getDefinition(t))
    if (errors.length) throw new Error(`${source}: ${errors.join('; ')}`)

    let clock = 1000
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => clock)
    // Every Math.random() of a frame, in the order nodes drew them: the native engine is handed
    // the same numbers.
    const random = Math.random
    let draws: number[] = []
    const randomSpy = vi.spyOn(Math, 'random').mockImplementation(() => {
      const d = random()
      draws.push(d)
      return d
    })
    const engine = new ExecutionEngine()
    try {
      for (const [type, fn] of Object.entries(builtinExecutors)) engine.registerExecutor(type, fn)
      engine.registerLifecycles(collectedLifecycles())
      engine.updateGraph(flow.nodes, flow.edges)
      const frames: unknown[] = []
      for (let f = 0; f < FRAMES; f++) {
        clock += STEPS[f % STEPS.length]
        draws = []
        await engine.executeFrame()
        const outputs: Record<string, unknown> = {}
        for (const n of flow.nodes) {
          const o = engine.getNodeOutputs(n.id)
          outputs[n.id] = o ? Object.fromEntries([...o].map(([k, v]) => [k, encodeValue(v)])) : null
        }
        frames.push(draws.length ? { now: clock, outputs, random: draws } : { now: clock, outputs })
      }
      const out = path.join(dir!, '_flows')
      fs.mkdirSync(out, { recursive: true })
      fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify({ format: VECTOR_FORMAT, name, source, doc, frames }))
    } finally {
      engine.stop()
      spy.mockRestore()
      randomSpy.mockRestore()
    }
  })
})
