/* eslint-disable vue/one-component-per-file -- the app and the edges it draws */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import type { Edge } from '@vue-flow/core'
import { useFlowsStore } from '@/stores/flows'
import { useRuntimeStore } from '@/stores/runtime'
import { getExecutionEngine } from '@/engine/ExecutionEngine'
import { useExecutionEngine } from '@/composables/useExecutionEngine'

/**
 * The watch that hands a running flow's edits to the engine looks at what runs, not at what Vue
 * Flow writes onto the store's nodes and edges as it draws them: a deep watch over those ran again
 * for each edge drawn, and past a hundred in one render Vue stopped it (Merry Main Street, 134
 * wires, opened while a flow played: "Maximum recursive updates exceeded in component <App>").
 */

beforeEach(() => setActivePinia(createPinia()))

/** Where the nodes are: each edge reads it itself, so each redraws as its own job, as Vue Flow's do. */
const at = ref(0)

/** An edge drawn as Vue Flow draws one: its render writes where its ends are onto the store's edge. */
const DrawnEdge = defineComponent({
  props: { index: { type: Number, required: true } },
  setup(props) {
    const flows = useFlowsStore()
    return () => {
      const edge = flows.activeFlow!.edges[props.index] as Edge & Record<string, unknown>
      edge.sourceX = at.value
      edge.targetX = at.value + 100
      return h('i')
    }
  },
})

function playing(wires: number) {
  const flows = useFlowsStore()
  const runtime = useRuntimeStore()
  const engine = getExecutionEngine()
  const flow = flows.createFlow('Big')
  flows.setActiveFlow?.(flow.id)
  const nodes = Array.from({ length: wires + 1 }, (_, i) => ({ id: `n${i}`, type: 'custom', position: { x: i * 10, y: 0 }, data: { nodeType: 'constant', value: i } }))
  flow.nodes = nodes as typeof flow.nodes
  flow.edges = Array.from({ length: wires }, (_, i) => ({ id: `e${i}`, source: `n${i}`, sourceHandle: 'value', target: `n${i + 1}`, targetHandle: 'value' })) as typeof flow.edges
  at.value = 0
  // The app: the engine's watch, and the canvas drawing each edge.
  mount(defineComponent({
    setup: () => {
      useExecutionEngine()
      return () => h('div', flows.activeFlow!.edges.map((e, index) => h(DrawnEdge, { key: e.id, index })))
    },
  }))
  runtime.start()
  const updateGraph = vi.spyOn(engine, 'updateGraph')
  // The store's own (reactive) flow: what the editor edits.
  return { flow: flows.activeFlow!, updateGraph }
}

describe('the running flow\'s graph watch', () => {
  it('lets Vue Flow draw 150 wires without handing anything to the engine', async () => {
    const { updateGraph } = playing(150)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    let thrown: unknown = null
    at.value = 1 // every edge redraws, each writing its ends
    await nextTick().catch((e) => { thrown = e })
    await nextTick()
    const said = [...warn.mock.calls, ...error.mock.calls].flat().map(String).join(' ') + String(thrown ?? '')
    warn.mockRestore()
    error.mockRestore()
    expect(said).not.toMatch(/recursive/i)
    expect(updateGraph).not.toHaveBeenCalled()
  })

  it('takes a node dragged as no change, a control or a wire as one', async () => {
    const { flow, updateGraph } = playing(3)
    flow.nodes[1].position = { x: 999, y: 5 }
    await nextTick()
    expect(updateGraph).not.toHaveBeenCalled()

    ;(flow.nodes[1].data as Record<string, unknown>).value = 42
    await nextTick()
    expect(updateGraph).toHaveBeenCalledTimes(1)

    flow.edges[0].targetHandle = 'other'
    await nextTick()
    expect(updateGraph).toHaveBeenCalledTimes(2)

    flow.edges = flow.edges.slice(1)
    await nextTick()
    expect(updateGraph).toHaveBeenCalledTimes(3)
  })
})
