import { describe, it, expect, beforeEach } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { VueFlow } from '@vue-flow/core'
import { useFlowsStore, type FlowState } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { useOwnElements } from '@/composables/useOwnElements'
import { allNodes } from '@/registry'

/** The canvas as EditorView has it: the active flow's nodes and wires on Vue Flow's `v-model`. */
const Canvas = defineComponent({
  setup() {
    const flows = useFlowsStore()
    useOwnElements(() => flows.activeFlow)
    return () => h(VueFlow, {
      nodes: flows.activeFlow!.nodes,
      edges: flows.activeFlow!.edges,
      'onUpdate:nodes': (v: FlowState['nodes']) => { flows.activeFlow!.nodes = v },
      'onUpdate:edges': (v: FlowState['edges']) => { flows.activeFlow!.edges = v },
    })
  },
})

/** A file as a language model writes one: ids that are only its own within it. */
const file = (name: string, from: string, to: string) => JSON.stringify({
  format: 'latch-flow', formatVersion: 2,
  flow: {
    id: name, name, kind: 'main',
    nodes: [{ id: from, type: 'lfo', version: 1, controls: { frequency: 2 } }, { id: to, type: 'oscilloscope', version: 1, controls: {} }],
    edges: [{ id: 'e1', from: `${from}:value`, to: `${to}:signal` }],
  },
})

const settle = async () => { for (let i = 0; i < 4; i++) await nextTick() }
const wires = (f: FlowState) => f.edges.map((e) => `${e.source}.${e.sourceHandle} > ${e.target}.${e.targetHandle}`)

describe('flows whose wires share ids', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const nodes = useNodesStore()
    for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
  })

  it('keep their own when the canvas goes from one to the other and back', async () => {
    const flows = useFlowsStore()
    const a = flows.importFlow(file('a', 'a1', 'a2'))!.id
    const canvas = mount(Canvas)
    await settle()
    const b = flows.importFlow(file('b', 'b1', 'b2'))!.id
    await settle()
    for (const id of [a, b, a]) {
      flows.setActiveFlow(id)
      await settle()
      expect(wires(flows.getFlowById(a)!)).toEqual(['a1.value > a2.signal'])
      expect(wires(flows.getFlowById(b)!)).toEqual(['b1.value > b2.signal'])
    }
    canvas.unmount()
  })
})
