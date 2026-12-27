import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount, flushPromises } from '@vue/test-utils'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'
import { useRuntimeStore } from '@/stores/runtime'
import ControlPanelView from '@/views/ControlPanelView.vue'
// The panel loads this when a tile first needs it. Compiled here, so the wait below isn't for that.
import '@/components/controls/NodeView.vue'

/**
 * E4 (b): a node that declares `performance` shows in the Control Panel without being on the
 * hand-built list, rendered from its `ui` schema (NodeView) or each control generically.
 */
vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })

function def(over: Partial<NodeDefinition>): NodeDefinition {
  return {
    id: 'x', name: 'X', version: '1.0.0', category: 'inputs', description: '', icon: 'box', platforms: ['web', 'electron'],
    inputs: [], outputs: [], controls: [], ...over,
  }
}

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  useUIStore()
  useRuntimeStore()
})

describe('Control Panel: declared tiles', () => {
  it('renders a declared node generically and writes edits to the node', async () => {
    const nodes = useNodesStore()
    nodes.register(def({ id: 'constant', name: 'Constant', controls: [{ id: 'value', type: 'number', label: 'Value', default: 0 }], performance: { size: { w: 3, h: 2 } } }))
    const flows = useFlowsStore()
    flows.createFlow('Panel')
    const n = flows.addNode('constant', { x: 0, y: 0 }, { value: 4 })!
    const w = mount(ControlPanelView, { attachTo: document.body })
    await flushPromises()
    const tile = w.get('.performance-tile')
    const input = tile.get('input[type="number"]')
    expect((input.element as HTMLInputElement).value).toBe('4')
    await input.setValue('7')
    await input.trigger('blur')
    expect(flows.activeFlow!.nodes.find((x) => x.id === n.id)!.data.value).toBe(7)
    w.unmount()
  })

  it('renders a declared ui schema through NodeView, and skips undeclared nodes', async () => {
    const nodes = useNodesStore()
    nodes.register(def({
      id: 'mixer-test', name: 'Mixer',
      controls: [{ id: 'level', type: 'slider', label: 'Level', default: 0.5, props: { min: 0, max: 1, step: 0.01 } }, { id: 'hidden', type: 'text', label: 'Hidden', default: '' }],
      performance: { ui: { rows: [{ widgets: [{ type: 'slider', bind: 'level' }] }] } },
    }))
    nodes.register(def({ id: 'plain', name: 'Plain', controls: [{ id: 'a', type: 'number', label: 'A', default: 0 }] }))
    const flows = useFlowsStore()
    flows.createFlow('Panel')
    flows.addNode('mixer-test', { x: 0, y: 0 }, {})
    flows.addNode('plain', { x: 0, y: 0 }, {})
    const w = mount(ControlPanelView, { attachTo: document.body })
    await flushPromises()
    const tiles = w.findAll('.performance-tile')
    expect(tiles).toHaveLength(1)
    await vi.waitFor(() => expect(tiles[0].find('.node-view').exists()).toBe(true)) // loaded when first needed
    expect(tiles[0].findAll('input[type="range"]')).toHaveLength(1)
    expect(tiles[0].find('input[type="text"]').exists()).toBe(false) // only what the schema lays out
    w.unmount()
  })
})
