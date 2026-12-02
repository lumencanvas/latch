import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount } from '@vue/test-utils'
// Import the store/registry chain BEFORE BaseNode.vue. `registry/components.ts`
// does `markRaw(BaseNode)` at module scope; if BaseNode.vue is the cycle entry
// point it is still mid-evaluation there → `markRaw(undefined)` crash. Loading a
// store first fully resolves BaseNode via components.ts before we import it here.
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { useFlowsStore } from '@/stores/flows'
import { useRuntimeStore } from '@/stores/runtime'
import BaseNode from '@/components/nodes/BaseNode.vue'
import NodeView from '@/components/controls/NodeView.vue'

/**
 * First @vue/test-utils component test in the repo. Guards the Phase-0 fix that
 * binds :min/:max on number controls (127 controls silently dropped them) and
 * clamps to the declared range on blur without hard-clamping per keystroke.
 */

function defWithNumberControls(): NodeDefinition {
  return {
    id: 'test-number',
    name: 'Test Number',
    version: '1.0.0',
    // 'data' is NOT a compact category, so inline controls render in the body.
    category: 'data',
    description: '',
    icon: 'box',
    platforms: ['web', 'electron'],
    inputs: [],
    outputs: [],
    controls: [
      { id: 'bounded', type: 'number', label: 'Bounded', default: 5, props: { min: 0, max: 10 } },
      { id: 'free', type: 'number', label: 'Free', default: 0 },
    ],
  }
}

function mountNode() {
  const nodesStore = useNodesStore()
  nodesStore.register(defWithNumberControls())

  return mount(BaseNode as unknown as Record<string, unknown>, {
    props: {
      id: 'node-1',
      type: 'test-number',
      data: { nodeType: 'test-number', bounded: 5, free: 0 },
      // The rest are required by Vue Flow's NodeProps; BaseNode doesn't read
      // them, but supplying them keeps the test output free of prop warnings.
      selected: false,
      connectable: true,
      position: { x: 0, y: 0 },
      dimensions: { width: 100, height: 50 },
      dragging: false,
      resizing: false,
      zIndex: 0,
      events: {},
    },
    global: {
      stubs: {
        Handle: true,
        NodeConnectionStatus: true,
      },
    },
  })
}

// An audio-category node (a COMPACT category) with 4 inline controls. Without `ui` it renders compact
// (icon-only); with `ui` it must render its NodeView body instead — the migrated audio editor nodes.
function defAudio(withUi: boolean): NodeDefinition {
  return {
    id: withUi ? 'test-audio-ui' : 'test-audio-plain',
    name: 'Test Audio',
    version: '1.0.0',
    category: 'audio',
    description: '',
    icon: 'box',
    platforms: ['web', 'electron'],
    inputs: [],
    outputs: [],
    controls: [
      { id: 'attack', type: 'number', label: 'A', default: 0.1 },
      { id: 'decay', type: 'number', label: 'D', default: 0.2 },
      { id: 'sustain', type: 'number', label: 'S', default: 0.5 },
      { id: 'release', type: 'number', label: 'R', default: 0.3 },
    ],
    ...(withUi
      ? { ui: { rows: [{ widgets: [{ type: 'env' as const, bind: '', props: { fields: ['attack', 'decay', 'sustain', 'release'] } }] }] } }
      : {}),
  }
}

function mountAudio(withUi: boolean) {
  useNodesStore().register(defAudio(withUi))
  const type = withUi ? 'test-audio-ui' : 'test-audio-plain'
  return mount(BaseNode as unknown as Record<string, unknown>, {
    props: {
      id: 'node-1', type, data: { nodeType: type },
      selected: false, connectable: true, position: { x: 0, y: 0 },
      dimensions: { width: 100, height: 50 }, dragging: false, resizing: false, zIndex: 0, events: {},
    },
    global: { stubs: { Handle: true, NodeConnectionStatus: true, EnvelopeEditor: true } },
  })
}

describe('BaseNode compact display vs declarative `ui`', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('a `ui` node in a compact category renders NodeView, not the compact icon body', () => {
    const w = mountAudio(true)
    expect(w.find('.node-view').exists()).toBe(true)
    expect(w.find('.compact-body').exists()).toBe(false)
  })

  it('the same node WITHOUT `ui` still compacts (guards that the exemption is what flips it)', () => {
    const w = mountAudio(false)
    expect(w.find('.compact-body').exists()).toBe(true)
    expect(w.find('.node-view').exists()).toBe(false)
  })
})

describe('BaseNode number controls', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('binds :min/:max from control.props', () => {
    const wrapper = mountNode()
    const numberInputs = wrapper.findAll('input[type="number"]')
    expect(numberInputs.length).toBe(2)

    const [bounded, free] = numberInputs
    expect(bounded.attributes('min')).toBe('0')
    expect(bounded.attributes('max')).toBe('10')

    // A control with no min/max must stay unbounded (attributes omitted).
    expect(free.attributes('min')).toBeUndefined()
    expect(free.attributes('max')).toBeUndefined()
  })

  it('clamps to max on blur but not while typing', async () => {
    const wrapper = mountNode()
    const flowsStore = useFlowsStore()
    const spy = vi.spyOn(flowsStore, 'updateNodeData').mockImplementation(() => {})

    const bounded = wrapper.findAll('input[type="number"]')[0]

    // Typing an out-of-range value fires @input — stored verbatim, NOT clamped.
    await bounded.setValue('999')
    expect(spy).toHaveBeenLastCalledWith('node-1', { bounded: 999 })

    // Blur settles the value to the declared max.
    await bounded.trigger('blur')
    expect(spy).toHaveBeenLastCalledWith('node-1', { bounded: 10 })
  })

  it('clamps to min on blur', async () => {
    const wrapper = mountNode()
    const flowsStore = useFlowsStore()
    const spy = vi.spyOn(flowsStore, 'updateNodeData').mockImplementation(() => {})

    const bounded = wrapper.findAll('input[type="number"]')[0]
    await bounded.setValue('-50')
    await bounded.trigger('blur')
    expect(spy).toHaveBeenLastCalledWith('node-1', { bounded: 0 })
  })

  it('leaves an unbounded control unchanged on blur', async () => {
    const wrapper = mountNode()
    const flowsStore = useFlowsStore()
    const spy = vi.spyOn(flowsStore, 'updateNodeData').mockImplementation(() => {})

    const free = wrapper.findAll('input[type="number"]')[1]
    await free.setValue('99999')
    await free.trigger('blur')
    expect(spy).toHaveBeenLastCalledWith('node-1', { free: 99999 })
  })
})

describe('BaseNode port type cues (WCAG 1.4.1 — non-colour)', () => {
  beforeEach(() => setActivePinia(createPinia()))

  // Outputs spanning the three line styles: number=solid, boolean=dotted, texture=dashed.
  function defWithTypedPorts(): NodeDefinition {
    return {
      id: 'test-ports', name: 'Test Ports', version: '1.0.0', category: 'data',
      description: '', icon: 'box', platforms: ['web', 'electron'],
      inputs: [],
      outputs: [
        { id: 'n', label: 'Num', type: 'number' },
        { id: 'b', label: 'Bool', type: 'boolean' },
        { id: 't', label: 'Tex', type: 'texture' },
      ],
      controls: [],
    }
  }

  function mountPorts() {
    useNodesStore().register(defWithTypedPorts())
    return mount(BaseNode as unknown as Record<string, unknown>, {
      props: {
        id: 'node-1', type: 'test-ports', data: { nodeType: 'test-ports' },
        selected: false, connectable: true, position: { x: 0, y: 0 },
        dimensions: { width: 100, height: 50 }, dragging: false, resizing: false, zIndex: 0, events: {},
      },
      global: { stubs: { Handle: true, NodeConnectionStatus: true } },
    })
  }

  it('renders each port type glyph in its label', () => {
    const w = mountPorts()
    const glyphs = w.findAll('.port-glyph').map(g => g.text())
    expect(glyphs).toEqual(['#', 'B', '▦'])
  })

  it('gives dotted/dashed ports a line-style class and leaves solid ports plain', () => {
    const w = mountPorts()
    // Only boolean (dotted) and texture (dashed) deviate from a filled dot.
    expect(w.findAll('.port-line-dotted').length).toBe(1)
    expect(w.findAll('.port-line-dashed').length).toBe(1)
    // The solid number port carries neither.
    const handles = w.findAll('.port-handle')
    expect(handles.length).toBe(3)
    expect(handles[0].classes()).not.toContain('port-line-dotted')
    expect(handles[0].classes()).not.toContain('port-line-dashed')
  })

  it('exposes the port type colour as a --port-color custom property for the ring', () => {
    const w = mountPorts()
    const boolHandle = w.findAll('.port-handle')[1]
    expect(boolHandle.attributes('style')).toContain('--port-color')
  })
})

describe('BaseNode conditional visibility (when / visibleWhen)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  // `vis` is the visibility declaration on the dependent 'extra' control — either the canonical
  // `when` or the legacy `visibleWhen`; both route through the same evaluator.
  function mountWith(modeValue: string, vis: Record<string, unknown>) {
    const nodesStore = useNodesStore()
    nodesStore.register({
      id: 'vis-test',
      name: 'Vis',
      version: '1.0.0',
      category: 'data',
      description: '',
      icon: 'box',
      platforms: ['web', 'electron'],
      inputs: [],
      outputs: [],
      controls: [
        { id: 'mode', type: 'select', label: 'Mode', default: 'a', props: { options: ['a', 'b'] } },
        { id: 'extra', type: 'text', label: 'Extra', default: '', ...vis },
      ],
    })
    return mount(BaseNode as unknown as Record<string, unknown>, {
      props: {
        id: 'n1',
        type: 'vis-test',
        data: { nodeType: 'vis-test', mode: modeValue, extra: '' },
        selected: false,
        connectable: true,
        position: { x: 0, y: 0 },
        dimensions: { width: 100, height: 50 },
        dragging: false,
        resizing: false,
        zIndex: 0,
        events: {},
      },
      global: { stubs: { Handle: true, NodeConnectionStatus: true } },
    })
  }

  // 'extra' (the only text input) is filtered out of inlineControls when its condition is unmet.
  const textCount = (w: ReturnType<typeof mountWith>) => w.findAll('input[type="text"]').length

  it('honors the canonical `when` (hidden when the sibling mismatches, shown when it matches)', () => {
    expect(textCount(mountWith('a', { when: { mode: 'b' } }))).toBe(0)
    expect(textCount(mountWith('b', { when: { mode: 'b' } }))).toBe(1)
  })

  it('still honors the legacy `visibleWhen`', () => {
    expect(textCount(mountWith('a', { visibleWhen: { controlId: 'mode', value: 'b' } }))).toBe(0)
    expect(textCount(mountWith('b', { visibleWhen: { controlId: 'mode', value: 'b' } }))).toBe(1)
  })
})

describe('BaseNode declarative ui (NodeView)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('renders <NodeView surface="node"> when the definition has a ui schema', () => {
    useNodesStore().register({
      id: 'ui-node',
      name: 'UI',
      version: '1.0.0',
      category: 'data',
      description: '',
      icon: 'box',
      platforms: ['web', 'electron'],
      inputs: [],
      outputs: [],
      controls: [{ id: 'amount', type: 'slider', label: 'Amount', default: 3, props: { min: 0, max: 10 } }],
      ui: { rows: [{ widgets: [{ type: 'slider', bind: 'amount' }] }] },
    })
    const wrapper = mount(BaseNode as unknown as Record<string, unknown>, {
      props: {
        id: 'n1',
        type: 'ui-node',
        data: { nodeType: 'ui-node', amount: 3 },
        selected: false,
        connectable: true,
        position: { x: 0, y: 0 },
        dimensions: { width: 100, height: 50 },
        dragging: false,
        resizing: false,
        zIndex: 0,
        events: {},
      },
      global: { stubs: { Handle: true, NodeConnectionStatus: true } },
    })
    const nv = wrapper.findComponent(NodeView)
    expect(nv.exists()).toBe(true)
    expect(nv.props('surface')).toBe('node')
  })
})

describe('BaseNode error badge', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('shows the error indicator and has-error class when the node has a runtime error', () => {
    const runtime = useRuntimeStore()
    runtime.addError({ nodeId: 'node-1', message: 'kaboom', timestamp: 1 })

    const wrapper = mountNode()

    expect(wrapper.classes()).toContain('has-error')
    const badge = wrapper.find('.error-indicator')
    expect(badge.exists()).toBe(true)
    expect(badge.attributes('title')).toBe('kaboom')
  })

  it('shows no error state when the node is healthy', () => {
    const wrapper = mountNode()

    expect(wrapper.classes()).not.toContain('has-error')
    expect(wrapper.find('.error-indicator').exists()).toBe(false)
  })
})


describe('BaseNode in-node control auto-layout', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  function manyControlsDef(n: number): NodeDefinition {
    return {
      id: 'test-many',
      name: 'Test Many',
      version: '1.0.0',
      category: 'data', // not compact → inline controls render
      description: '',
      icon: 'box',
      platforms: ['web', 'electron'],
      inputs: [],
      outputs: [],
      controls: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, type: 'number', label: `Control ${i}`, default: 0 })),
    }
  }

  function mountMany(n: number, data: Record<string, unknown> = {}) {
    useNodesStore().register(manyControlsDef(n))
    return mount(BaseNode as unknown as Record<string, unknown>, {
      props: {
        id: 'node-many', type: 'test-many', data: { nodeType: 'test-many', ...data },
        selected: false, connectable: true, position: { x: 0, y: 0 }, dimensions: { width: 100, height: 50 },
        dragging: false, resizing: false, zIndex: 0, events: {},
      },
      global: { stubs: { Handle: true, NodeConnectionStatus: true } },
    })
  }

  it('caps inline controls and offers the rest in the Properties panel', async () => {
    const wrapper = mountMany(20)
    expect(wrapper.findAll('.inline-control')).toHaveLength(8)
    const more = wrapper.find('.more-controls-btn')
    expect(more.text()).toContain('+12')
    const { useUIStore } = await import('@/stores/ui')
    const ui = useUIStore()
    ui.propertiesPanelOpen = false
    await more.trigger('click')
    expect(ui.inspectedNode).toBe('node-many')
    expect(ui.propertiesPanelOpen).toBe(true)
  })

  it('shows no overflow affordance when everything fits', () => {
    const wrapper = mountMany(3)
    expect(wrapper.findAll('.inline-control')).toHaveLength(3)
    expect(wrapper.find('.more-controls-btn').exists()).toBe(false)
  })

  it('collapsed state comes from node data (survives remounts / save / undo)', async () => {
    const flows = useFlowsStore()
    flows.createFlow('T')
    const collapsed = mountMany(3, { _collapsed: true })
    expect(collapsed.classes()).toContain('collapsed')
    expect(collapsed.find('.node-body').exists()).toBe(false)
  })
})

describe('BaseNode ports shown by mode (`when`)', () => {
  beforeEach(() => setActivePinia(createPinia()))

  function mountModal(mode: string) {
    useNodesStore().register({
      id: 'test-modal', name: 'Modal', version: '1.0.0', category: 'data', description: '', icon: 'box', platforms: ['web', 'electron'],
      inputs: [],
      outputs: [
        { id: 'always', label: 'Always', type: 'number' },
        { id: 'bend', label: 'Bend', type: 'number', when: { mode: { in: ['bend', 'all'] } } },
        { id: 'program', label: 'Program', type: 'number', when: { mode: 'all' } },
      ],
      controls: [{ id: 'mode', type: 'select', label: 'Mode', default: 'notes', props: { options: ['notes', 'bend', 'all'] } }],
    })
    const flows = useFlowsStore()
    flows.createFlow('Ports')
    return mount(BaseNode as unknown as Record<string, unknown>, {
      props: {
        id: 'node-1', type: 'test-modal', data: { nodeType: 'test-modal', mode },
        selected: false, connectable: true, position: { x: 0, y: 0 },
        dimensions: { width: 100, height: 50 }, dragging: false, resizing: false, zIndex: 0, events: {},
      },
      global: { stubs: { Handle: true, NodeConnectionStatus: true } },
    })
  }
  const labels = (w: ReturnType<typeof mountModal>) => w.findAll('.port-label-right').map((l) => l.text().replace(/^\W+\s*/, ''))

  it("shows only the ports the node's mode uses", () => {
    expect(labels(mountModal('notes')).join()).toMatch(/^Always[^,]*$/)
    expect(labels(mountModal('bend'))).toHaveLength(2)
    expect(labels(mountModal('all'))).toHaveLength(3)
  })

  it('keeps showing a hidden port while it is wired', () => {
    const w = mountModal('notes')
    useFlowsStore().activeFlow!.edges.push({ id: 'e1', source: 'node-1', sourceHandle: 'program', target: 'x', targetHandle: 'in' } as never)
    return w.vm.$nextTick().then(() => {
      expect(labels(w)).toHaveLength(2)
      expect(labels(w).join()).toContain('Program')
    })
  })
})

describe('BaseNode time per frame (Performance → On nodes)', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('shows the node\'s time on its header when turned on, running and over half a millisecond', async () => {
    const w = mountNode()
    const runtime = useRuntimeStore()
    const { useUIStore } = await import('@/stores/ui')
    const ui = useUIStore()
    runtime.status = 'running'
    runtime.updateNodeMetrics('node-1', { lastExecutionTime: 2.34 })
    await w.vm.$nextTick()
    expect(w.find('.node-timing').exists()).toBe(false) // off by default
    ui.showNodeTimings = true
    await w.vm.$nextTick()
    expect(w.find('.node-timing').text()).toBe('2.3 ms')
    runtime.updateNodeMetrics('node-1', { lastExecutionTime: 0.1 })
    await w.vm.$nextTick()
    expect(w.find('.node-timing').exists()).toBe(false) // cheap nodes stay quiet
  })
})
