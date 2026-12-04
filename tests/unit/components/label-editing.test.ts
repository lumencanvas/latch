/**
 * Renaming a node: on the canvas (double-click the title) and in the Properties panel (click the
 * name). Enter or leaving the field saves the trimmed name if it changed and isn't empty; Escape
 * leaves it as it was. The panel's rename is its own undo step.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { useHistoryStore } from '@/stores/history'
import BaseNode from '@/components/nodes/BaseNode.vue'
import PropertiesPanel from '@/components/layout/PropertiesPanel.vue'

const def = { id: 'rename-probe', name: 'Probe', version: '1', category: 'data', description: '', icon: 'box', platforms: ['web'], inputs: [], outputs: [], controls: [] } as unknown as NodeDefinition

let flows: ReturnType<typeof useFlowsStore>
let nodeId: string
let wrapper: VueWrapper | null = null
beforeEach(() => {
  setActivePinia(createPinia())
  useNodesStore().register(def)
  flows = useFlowsStore()
  flows.setActiveFlow(flows.createFlow('t').id)
  nodeId = flows.addNode('rename-probe', { x: 0, y: 0 })!.id
})
afterEach(() => { wrapper?.unmount(); wrapper = null })

const label = () => flows.activeFlow!.nodes[0].data.label as string | undefined

function mountNode() {
  const data = flows.activeFlow!.nodes[0].data
  wrapper = mount(BaseNode as unknown as Record<string, unknown>, {
    attachTo: document.body,
    props: { id: nodeId, type: 'rename-probe', data, selected: false, connectable: true, position: { x: 0, y: 0 }, dimensions: { width: 100, height: 50 }, dragging: false, resizing: false, zIndex: 0, events: {} },
    global: { stubs: { Handle: true, NodeConnectionStatus: true } },
  })
  return { w: wrapper, open: () => wrapper!.find('.node-title').trigger('dblclick'), input: () => wrapper!.find('input.node-title-input') }
}

function mountPanel() {
  useUIStore().setInspectedNode(nodeId)
  wrapper = mount(PropertiesPanel, {
    attachTo: document.body,
    global: { stubs: { TexturePreview: true, ConnectionSelect: true, TemplateSelect: true, HttpTemplateEditor: true, AssetPickerControl: true, DebugPanel: true } },
  })
  return { w: wrapper, open: () => wrapper!.find('.node-name').trigger('click'), input: () => wrapper!.find('input.node-name-input') }
}

// Unnamed, the canvas shows the node's type and the panel its definition's name.
describe.each([['canvas', mountNode, 'rename-probe'], ['panel', mountPanel, 'Probe']] as const)('renaming on the %s', (_, mountIt, shown) => {
  it('opens the field with the name, focused and selected', async () => {
    const { open, input } = mountIt()
    await open()
    await nextTick()
    const el = input().element as HTMLInputElement
    expect(el.value).toBe(shown)
    expect(document.activeElement).toBe(el)
    expect([el.selectionStart, el.selectionEnd]).toEqual([0, shown.length])
  })

  it('saves the trimmed name on Enter', async () => {
    const { open, input } = mountIt()
    await open()
    await input().setValue('  Kick  ')
    await input().trigger('keydown', { key: 'Enter' })
    expect(label()).toBe('Kick')
    expect(input().exists()).toBe(false)
  })

  it('saves when the field loses focus', async () => {
    const { open, input } = mountIt()
    await open()
    await input().setValue('Snare')
    await input().trigger('blur')
    expect(label()).toBe('Snare')
  })

  it('keeps the name on Escape, and on an empty or unchanged one', async () => {
    const { open, input } = mountIt()
    await open()
    await input().setValue('Nope')
    await input().trigger('keydown', { key: 'Escape' })
    expect(input().exists()).toBe(false)
    expect(label()).toBeUndefined()
    for (const v of ['   ', shown]) {
      await open()
      await input().setValue(v)
      await input().trigger('keydown', { key: 'Enter' })
      expect(label()).toBeUndefined()
    }
  })
})

describe('renaming in the panel', () => {
  it('is its own undo step', async () => {
    const { open, input } = mountPanel()
    await open()
    await input().setValue('Hat')
    await input().trigger('keydown', { key: 'Enter' })
    expect(useHistoryStore().lastUndoDescription(flows.activeFlowId!)).toBe('Rename to Hat')
  })

  it('closes the field when another node is inspected', async () => {
    const other = flows.addNode('rename-probe', { x: 0, y: 0 })!.id
    const { open, input } = mountPanel()
    await open()
    useUIStore().setInspectedNode(other)
    await nextTick()
    expect(input().exists()).toBe(false)
  })
})
