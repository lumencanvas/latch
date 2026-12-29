/** What a person does on the canvas reaches the stores. Vue Flow's hooks are called by hand here. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { effectScope, nextTick, ref, type EffectScope } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { useCanvasEvents } from '@/composables/useCanvasEvents'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { allNodes } from '@/registry'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'

let scope: EffectScope
let flows: ReturnType<typeof useFlowsStore>
let ui: ReturnType<typeof useUIStore>
let events: ReturnType<typeof useCanvasEvents>
let does: Record<string, (e: unknown) => void>
const say = vi.fn()
const addEdges = vi.fn()
const setCenter = vi.fn()
const selected = ref<{ id: string }[]>([])
const shown = ref(true)

beforeEach(() => {
  vi.clearAllMocks()
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) nodes.register(d)
  flows = useFlowsStore()
  ui = useUIStore()
  flows.createFlow('T')
  does = {}
  selected.value = []
  shown.value = true
  const hook = (name: string) => (fn: (e: unknown) => void) => { does[name] = fn }
  scope = effectScope()
  events = scope.run(() => useCanvasEvents({
    addEdges, setCenter, getSelectedNodes: selected, viewport: ref({ x: 0, y: 0, zoom: 0.5 }),
    onConnect: hook('connect'), onNodeDragStart: hook('dragStart'), onNodeDragStop: hook('dragStop'), onPaneClick: hook('paneClick'), onNodeClick: hook('click'), onNodeDoubleClick: hook('doubleClick'),
  } as never, say, () => shown.value))!
})
afterEach(() => scope.stop())

const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) => ({ source, sourceHandle, target, targetHandle })

describe('wiring', () => {
  it('a wire that fits is added; one that does not says why', () => {
    const a = flows.addNode('constant', { x: 0, y: 0 })!, b = flows.addNode('add', { x: 300, y: 0 })!, out = flows.addNode('audio-output', { x: 0, y: 0 })!
    const fits = wire(a.id, 'value', b.id, 'a')
    expect(events.isValidConnection(fits)).toBe(true)
    does.connect(fits)
    expect(addEdges).toHaveBeenCalledWith([fits])
    expect(flows.activeFlow!.edges).toHaveLength(1)
    expect(say).not.toHaveBeenCalled()
    expect(events.isValidConnection(wire(a.id, 'value', out.id, 'audio'))).toBe(false)
    expect(say).toHaveBeenCalledWith(expect.stringContaining('Cannot connect'))
  })
})

describe('selecting', () => {
  it('one selected node is inspected, none clears it, and several leave it', async () => {
    selected.value = [{ id: 'a' }]
    await nextTick()
    expect([ui.selectedNodes, ui.inspectedNode]).toEqual([['a'], 'a'])
    selected.value = [{ id: 'a' }, { id: 'b' }]
    await nextTick()
    expect([ui.selectedNodes, ui.inspectedNode]).toEqual([['a', 'b'], 'a'])
    does.paneClick({})
    expect([ui.selectedNodes, ui.inspectedNode]).toEqual([[], null])
    does.click({ node: { id: 'b' }, event: { shiftKey: true } })
    expect(ui.inspectedNode).toBeNull()
    does.click({ node: { id: 'b' }, event: { shiftKey: false } })
    expect(ui.inspectedNode).toBe('b')
  })

  it('what is selected from elsewhere is selected on the canvas, at once', () => {
    const [a, b, c] = [0, 1, 2].map(() => flows.addNode('constant', { x: 0, y: 0 })!.id)
    const drawn = () => flows.activeFlow!.nodes.filter((n) => (n as { selected?: boolean }).selected).map((n) => n.id)
    ui.selectNodes([a, b])
    expect(drawn()).toEqual([a, b])
    ui.selectNodes([c])
    expect(drawn()).toEqual([c])
    ui.addToSelection(a)
    expect(drawn()).toEqual([a, c])
    ui.clearSelection()
    expect(drawn()).toEqual([])
  })

  it('a node asked for from elsewhere is selected and gone to', async () => {
    const n = flows.addNode('constant', { x: 1000, y: 500 })!
    ui.requestFocusNode(n.id)
    await nextTick()
    expect(ui.selectedNodes).toEqual([n.id])
    expect(setCenter).toHaveBeenCalledWith(1100, 560, { zoom: 0.8, duration: 300 })
  })
})

describe('changing the flow', () => {
  it('a drag is one step to undo', () => {
    const h = scope.run(() => useFlowHistory())!
    const n = flows.addNode('constant', { x: 0, y: 0 })!
    does.dragStart({})
    does.dragStop({ node: { id: n.id, position: { x: 90, y: 40 } } })
    expect(flows.activeFlow!.nodes[0].position).toEqual({ x: 90, y: 40 })
    h.undo()
    expect(flows.activeFlow!.nodes[0].position).toEqual({ x: 0, y: 0 })
  })

  it("nodes deleted with Vue Flow's key go from the flow, the selection and the panel, as one step", () => {
    const h = scope.run(() => useFlowHistory())!
    const a = flows.addNode('constant', { x: 0, y: 0 })!, b = flows.addNode('constant', { x: 0, y: 0 })!
    ui.selectNodes([a.id, b.id])
    ui.setInspectedNode(a.id)
    events.onNodesChange([{ type: 'remove', id: a.id }, { type: 'remove', id: b.id }] as never)
    expect([flows.activeFlow!.nodes, ui.selectedNodes, ui.inspectedNode]).toEqual([[], [], null])
    h.undo()
    expect(flows.activeFlow!.nodes).toHaveLength(2)
  })

  it('double-clicking a Subflow node opens its subflow', () => {
    const parent = flows.activeFlowId!
    const sub = flows.createSubflow('Sub')!
    flows.setActiveFlow(parent)
    ui.selectNodes(['x'])
    does.doubleClick({ node: { data: { nodeType: 'constant', subflowId: sub.id } } })
    expect(flows.activeFlow!.name).toBe('T')
    does.doubleClick({ node: { data: { nodeType: 'subflow', subflowId: sub.id } } })
    expect(flows.activeFlow!.name).toBe('Sub')
    expect(ui.selectedNodes).toEqual([])
  })
})

describe('a node asked for from elsewhere', () => {
  it('is selected and shown, each time, once the canvas is on screen', async () => {
    const n = flows.addNode('constant', { x: 500, y: 300 })!
    shown.value = false
    ui.requestFocusNode(n.id)
    await nextTick()
    expect(setCenter).not.toHaveBeenCalled()
    shown.value = true
    await nextTick()
    expect(ui.selectedNodes).toEqual([n.id])
    expect(setCenter).toHaveBeenCalledWith(600, 360, { zoom: 0.8, duration: 300 })
    ui.requestFocusNode(n.id)
    await nextTick()
    expect(setCenter).toHaveBeenCalledTimes(2)
  })
})
