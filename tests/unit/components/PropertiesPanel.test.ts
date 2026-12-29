import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount } from '@vue/test-utils'
// Import the store chain BEFORE the .vue files (see BaseNode.test.ts) so the
// markRaw(component) cycle in registry/components.ts is fully resolved first.
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { useControlPanelStore } from '@/stores/controlPanel'
import PropertiesPanel from '@/components/layout/PropertiesPanel.vue'
import ControlRenderer from '@/components/controls/ControlRenderer.vue'
import NodeView from '@/components/controls/NodeView.vue'
import TemplateSelect from '@/components/connections/TemplateSelect.vue'
import HttpTemplateEditor from '@/components/connections/HttpTemplateEditor.vue'
import { useConnectionsStore } from '@/stores/connections'
import { useRuntimeStore } from '@/stores/runtime'
import { coreTypes, engineInUse } from '@/engine/hybrid/status'
import { typesInTypeScript } from '@/engine/hybrid/placement'

/**
 * Guards the Phase-3 migration WIRING on the panel side (the audit found PropertiesPanel was
 * mounted by zero tests, leaving the whole delegate/undo chain unguarded). We stub the heavy
 * children — including <ControlRenderer>, which is unit-tested on its own — and assert the panel
 * (a) routes each primitive control to <ControlRenderer context="panel"> with the right model
 * value, (b) commits an emitted `update` through updateNodeData (the recorded/undoable write), and
 * (c) does NOT route a non-primitive control (code) to <ControlRenderer>.
 */
function def(): NodeDefinition {
  return {
    id: 'panel-test',
    name: 'Panel Test',
    version: '1.0.0',
    category: 'data',
    description: 'x',
    icon: 'box',
    platforms: ['web', 'electron'],
    inputs: [],
    outputs: [],
    controls: [
      { id: 'amount', type: 'number', label: 'Amount', default: 5, props: { min: 0, max: 100 } },
      { id: 'snippet', type: 'code', label: 'Snippet', default: '' },
    ],
  }
}

function mountPanel() {
  const nodesStore = useNodesStore()
  nodesStore.register(def())
  const flowsStore = useFlowsStore()
  flowsStore.createFlow('t')
  const node = flowsStore.addNode('panel-test', { x: 0, y: 0 }, { amount: 7 })!
  useUIStore().setInspectedNode(node.id)

  const wrapper = mount(PropertiesPanel, {
    global: {
      stubs: {
        TexturePreview: true,
        ConnectionSelect: true,
        TemplateSelect: true,
        HttpTemplateEditor: true,
        AssetPickerControl: true,
        DebugPanel: true,
      },
    },
  })
  return { wrapper, nodeId: node.id }
}

describe('PropertiesPanel — ControlRenderer delegation', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('routes a primitive control to <ControlRenderer context="panel"> with its current value', () => {
    const { wrapper } = mountPanel()
    const crs = wrapper.findAllComponents(ControlRenderer)
    // Only the primitive (number) control delegates; the code control does not.
    expect(crs.length).toBe(1)
    const cr = crs[0]
    expect(cr.props('context')).toBe('panel')
    expect(cr.props('modelValue')).toBe(7)
    expect((cr.props('control') as { id: string }).id).toBe('amount')
  })

  it('does NOT route a non-primitive (code) control to <ControlRenderer>', () => {
    const { wrapper } = mountPanel()
    // The code control renders its inline preview, not a ControlRenderer.
    expect(wrapper.find('.control-code').exists()).toBe(true)
    expect(wrapper.findAllComponents(ControlRenderer).length).toBe(1)
  })

  it('commits an emitted update through the recorded updateNodeData write', async () => {
    const { wrapper, nodeId } = mountPanel()
    const flowsStore = useFlowsStore()
    const spy = vi.spyOn(flowsStore, 'updateNodeData').mockImplementation(() => {})

    await wrapper.findComponent(ControlRenderer).vm.$emit('update', 42)

    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy).toHaveBeenCalledWith(nodeId, { amount: 42 })
  })

  it('renders <NodeView surface="panel"> and commits its update when the def has a ui schema', async () => {
    useNodesStore().register({
      id: 'ui-node',
      name: 'UI',
      version: '1.0.0',
      category: 'data',
      description: 'x',
      icon: 'box',
      platforms: ['web', 'electron'],
      inputs: [],
      outputs: [],
      controls: [{ id: 'amount', type: 'slider', label: 'Amount', default: 3, props: { min: 0, max: 10 } }],
      ui: { rows: [{ widgets: [{ type: 'slider', bind: 'amount' }] }] },
    })
    const flowsStore = useFlowsStore()
    flowsStore.createFlow('t')
    const node = flowsStore.addNode('ui-node', { x: 0, y: 0 }, { amount: 3 })!
    useUIStore().setInspectedNode(node.id)
    const wrapper = mount(PropertiesPanel, {
      global: {
        stubs: {
          TexturePreview: true, ConnectionSelect: true, TemplateSelect: true,
          HttpTemplateEditor: true, AssetPickerControl: true, DebugPanel: true,
        },
      },
    })
    const nv = wrapper.findComponent(NodeView)
    expect(nv.exists()).toBe(true)
    expect(nv.props('surface')).toBe('panel')

    const spy = vi.spyOn(flowsStore, 'updateNodeData').mockImplementation(() => {})
    nv.vm.$emit('update', 'amount', 7)
    expect(spy).toHaveBeenCalledWith(node.id, { amount: 7 })
  })
})

describe('PropertiesPanel — renaming a node', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('is one undo step (roadmap #11: it used to bypass undo)', async () => {
    const { wrapper, nodeId } = mountPanel()
    const flowsStore = useFlowsStore()
    const { useFlowHistory } = await import('@/composables/useFlowHistory')
    const label = () => (flowsStore.activeFlow!.nodes.find((n) => n.id === nodeId)!.data as Record<string, unknown>).label
    const before = label()
    await wrapper.find('.edit-label-btn').trigger('click')
    const input = wrapper.find('.node-name-input')
    await input.setValue('Kick drum')
    await input.trigger('keydown', { key: 'Enter' })
    expect(label()).toBe('Kick drum')
    expect(useFlowHistory().undo()).toBe(true)
    expect(label()).toBe(before)
  })
})

describe('PropertiesPanel — deleting the node', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('undo brings back its exposed control and tile, as a canvas delete does (third review)', async () => {
    const { wrapper, nodeId } = mountPanel()
    const flowsStore = useFlowsStore()
    const ui = useControlPanelStore()
    const { useFlowHistory } = await import('@/composables/useFlowHistory')
    ui.exposeControl(nodeId, 'amount', 'Amount')
    ui.ensureControlLayouts([{ key: nodeId, nodeType: 'panel-test' }], 12)
    await wrapper.find('.delete-node-btn').trigger('click')
    expect(flowsStore.activeFlow!.nodes).toEqual([])
    expect(useFlowHistory().undo()).toBe(true)
    expect(flowsStore.activeFlow!.nodes.map((n) => n.id)).toEqual([nodeId])
    expect(ui.exposedControls.map((c) => c.nodeId)).toEqual([nodeId])
    expect(ui.controlPanelLayout.map((l) => l.nodeId)).toContain(nodeId)
  })
})

describe('PropertiesPanel — conditional visibility via evaluateWhen', () => {
  beforeEach(() => setActivePinia(createPinia()))

  // `vis` is the visibility declaration on the dependent control — the canonical `when` OR the
  // legacy panel-only `props.showWhen`. (Before Phase 3, the panel ignored `visibleWhen`; honoring
  // the canonical `when` is the 3b harmonization that makes it consistent with the canvas.)
  function mountWith(triggerValue: string, vis: Record<string, unknown>) {
    const nodesStore = useNodesStore()
    nodesStore.register({
      id: 'sw-test',
      name: 'ShowWhen',
      version: '1.0.0',
      category: 'data',
      description: 'x',
      icon: 'box',
      platforms: ['web', 'electron'],
      inputs: [],
      outputs: [],
      controls: [
        { id: 'trigger', type: 'select', label: 'Trigger', default: 'off', props: { options: ['off', 'on'] } },
        { id: 'dependent', type: 'number', label: 'Dependent', default: 0, ...vis },
      ],
    })
    const flowsStore = useFlowsStore()
    flowsStore.createFlow('t')
    const node = flowsStore.addNode('sw-test', { x: 0, y: 0 }, { trigger: triggerValue })!
    useUIStore().setInspectedNode(node.id)
    const wrapper = mount(PropertiesPanel, {
      global: {
        stubs: {
          TexturePreview: true,
          ConnectionSelect: true,
          TemplateSelect: true,
          HttpTemplateEditor: true,
          AssetPickerControl: true,
          DebugPanel: true,
        },
      },
    })
    const dep = wrapper.findAll('.control-item').find((i) => i.text().includes('Dependent'))!
    // v-show renders the element but toggles inline `display: none` — assert on that directly
    // (test-utils isVisible() doesn't observe inline styles on a detached mount here).
    return dep.attributes('style') ?? ''
  }

  it('honors the canonical `when` (the panel/canvas harmonization)', () => {
    expect(mountWith('off', { when: { trigger: 'on' } })).toContain('display: none')
    expect(mountWith('on', { when: { trigger: 'on' } })).not.toContain('display: none')
  })

  it('still honors the legacy `props.showWhen`', () => {
    expect(mountWith('off', { props: { showWhen: { trigger: 'on' } } })).toContain('display: none')
    expect(mountWith('on', { props: { showWhen: { trigger: 'on' } } })).not.toContain('display: none')
  })
})

describe('PropertiesPanel: what else it shows', () => {
  const stubs = { TexturePreview: true, ConnectionSelect: true, TemplateSelect: true, HttpTemplateEditor: true, AssetPickerControl: true, DebugPanel: true }
  beforeEach(() => { setActivePinia(createPinia()); localStorage.clear() })

  /** The panel open on a new node of a type like `panel-test`, with `more`. */
  async function on(more: Partial<NodeDefinition>, data: Record<string, unknown> = {}) {
    useNodesStore().register({ ...def(), ...more })
    const flows = useFlowsStore()
    if (!flows.activeFlow) flows.createFlow('t')
    const id = flows.addNode(more.id ?? 'panel-test', { x: 0, y: 0 }, data)!.id
    const wrapper = mount(PropertiesPanel, { global: { stubs } })
    useUIStore().setInspectedNode(id)
    await wrapper.vm.$nextTick()
    const tab = async (name: string) => { await wrapper.findAll('.panel-tab').find((t) => t.text() === name)!.trigger('click') }
    return { wrapper, id, tab }
  }

  it('opens on Info the first time a node is inspected, on Properties after that', async () => {
    const info = { overview: 'Does a thing.', tips: ['Try it slow'], pairsWith: ['panel-pair', 'gone'] }
    useNodesStore().register({ ...def(), id: 'panel-pair', name: 'Pair' })
    const { wrapper } = await on({ info })
    expect(wrapper.find('.panel-tab.active').text()).toBe('Info')
    expect(wrapper.find('.info-overview').text()).toBe('Does a thing.')
    expect(wrapper.findAll('.info-tips li').map((t) => t.text())).toEqual(['Try it slow'])
    expect(wrapper.findAll('.paired-node-chip').map((c) => c.text())).toEqual(['Pair', 'gone'])
    // A pair is searched for in the palette, until the node is left.
    await wrapper.findAll('.paired-node-chip')[0].trigger('click')
    expect(useNodesStore().searchQuery).toBe('Pair')
    useUIStore().setInspectedNode(null)
    await wrapper.vm.$nextTick()
    expect(useNodesStore().searchQuery).toBe('')
    wrapper.unmount()
    const again = await on({ id: 'panel-plain' })
    expect(again.wrapper.find('.panel-tab.active').text()).toBe('Properties')
    await again.tab('Info')
    expect(again.wrapper.text()).toContain('No additional info available for this node.')
  })

  it('puts a control on the Control Panel, and takes it off', async () => {
    const { wrapper, id, tab } = await on({})
    await tab('Properties')
    await wrapper.find('.expose-btn').trigger('click')
    expect(useControlPanelStore().exposedControls).toMatchObject([{ nodeId: id, controlId: 'amount', label: 'Amount' }])
    expect(wrapper.find('.control-item').classes()).toContain('exposed')
    await wrapper.find('.expose-btn').trigger('click')
    expect(useControlPanelStore().exposedControls).toEqual([])
  })

  it('lists its ports, with what each output gives', async () => {
    const { wrapper, id, tab } = await on({
      inputs: [{ id: 'in', type: 'number', label: 'In', required: true }],
      outputs: [{ id: 'a', type: 'number', label: 'A' }, { id: 'b', type: 'data', label: 'B' }, { id: 'c', type: 'string', label: 'C' }],
    })
    await tab('Properties')
    useRuntimeStore().updateNodeMetrics(id, { outputValues: { a: 1 / 3, b: [1, 2] } })
    await wrapper.vm.$nextTick()
    expect(wrapper.findAll('.output-item').map((o) => o.text())).toEqual(['Anumber0.333', 'BdataArray[2]', 'Cstring—'])
    expect(wrapper.findAll('.input-item').map((o) => o.text())).toEqual(['Innumberrequired'])
  })

  it('says which language runs a node the core has, and changes it', async () => {
    const { wrapper, tab } = await on({})
    await tab('Properties')
    expect(wrapper.find('#runs-in').exists()).toBe(false)
    engineInUse.value = 'rust'
    coreTypes.value = new Set(['panel-test'])
    await wrapper.vm.$nextTick()
    const select = wrapper.find('#runs-in')
    expect((select.element as HTMLSelectElement).value).toBe('rust')
    await select.setValue('ts')
    expect([...typesInTypeScript.value]).toEqual(['panel-test'])
    await select.setValue('rust')
    expect([...typesInTypeScript.value]).toEqual([])
    engineInUse.value = 'ts'
    coreTypes.value = new Set()
  })

  it("edits, adds and deletes a connection's HTTP templates", async () => {
    const connections = useConnectionsStore()
    const template = (id: string, name = id) => ({ id, name, method: 'GET' as const, path: '/' })
    connections.addConnection({ id: 'api', name: 'API', protocol: 'http', baseUrl: 'https://example.com', templates: [template('one')], enabled: true, autoConnect: false } as never)
    const saved = () => (connections.connections.find((c) => c.id === 'api') as unknown as { templates: Array<{ name: string }> }).templates.map((t) => t.name)
    const { wrapper, tab } = await on({
      controls: [
        { id: 'connectionId', type: 'connection', label: 'Connection', default: '', props: { protocol: 'http' } },
        { id: 'templateId', type: 'template-select', label: 'Template', default: '', props: { connectionControlId: 'connectionId', allowInline: true } },
      ],
    }, { connectionId: 'api', templateId: 'one' })
    await tab('Properties')
    const select = wrapper.findComponent(TemplateSelect)
    expect(select.props()).toMatchObject({ modelValue: 'one', connectionId: 'api', allowInline: true })
    const editor = () => wrapper.findComponent(HttpTemplateEditor)
    select.vm.$emit('edit-template', 'one')
    await wrapper.vm.$nextTick()
    expect(editor().props()).toMatchObject({ open: true, connection: { id: 'api' }, template: { id: 'one' } })
    editor().vm.$emit('save', template('one', 'renamed'))
    await wrapper.vm.$nextTick()
    expect(saved()).toEqual(['renamed'])
    expect(editor().props('open')).toBe(false)
    select.vm.$emit('add-template')
    await wrapper.vm.$nextTick()
    expect(editor().props()).toMatchObject({ open: true, connection: { id: 'api' }, template: undefined })
    editor().vm.$emit('save', template('two'))
    expect(saved()).toEqual(['renamed', 'two'])
    select.vm.$emit('edit-template', 'one')
    await wrapper.vm.$nextTick()
    editor().vm.$emit('delete', 'one')
    expect(saved()).toEqual(['two'])
  })
})
