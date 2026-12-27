/**
 * Adding to the canvas from EditorView's composables (refactor 3.4): dropping and tapping nodes in,
 * the wire-drop suggestions, and example flows (starter cards, open as a new flow). Each add is one
 * undo step. Vue Flow's `project` is the identity here.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { useNodesStore } from '@/stores/nodes'
import { allNodes } from '@/registry'
import { flowSnippets, STARTER_FLOW_IDS } from '@/data/flow-snippets'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { useNodeDrop } from '@/composables/useNodeDrop'
import { useWireSuggestions } from '@/composables/useWireSuggestions'
import { useSnippetPlacement } from '@/composables/useSnippetPlacement'

const project = (p: { x: number; y: number }) => ({ x: p.x, y: p.y })
let flows: ReturnType<typeof useFlowsStore>
let ui: ReturnType<typeof useUIStore>

beforeEach(() => {
  document.body.innerHTML = '<div class="flow-canvas"><div class="vue-flow__pane"></div></div>'
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
  flows = useFlowsStore()
  ui = useUIStore()
  flows.createFlow('T')
})
const run = <T>(fn: () => T): T => effectScope().run(fn)!
const types = () => flows.activeFlow!.nodes.map((n) => n.data.nodeType)

describe('dropping and tapping nodes in', () => {
  it('an HTML5 drop adds the node at the point, with its label and definition, as one step', () => {
    const { onDrop, onDragOver } = run(() => useNodeDrop({ project, shown: () => true }))
    const h = run(() => useFlowHistory())
    const over = { preventDefault: vi.fn(), dataTransfer: { dropEffect: '' } } as unknown as DragEvent
    onDragOver(over)
    expect(over.dataTransfer!.dropEffect).toBe('copy')
    onDrop({ preventDefault: vi.fn(), clientX: 120, clientY: 80, dataTransfer: { getData: () => 'add' } } as unknown as DragEvent)
    const n = flows.activeFlow!.nodes[0]
    expect(n.data.nodeType).toBe('add')
    expect(n.position).toEqual({ x: 120, y: 80 })
    expect(n.data.label).toBe(useNodesStore().getDefinition('add')!.name)
    onDrop({ preventDefault: vi.fn(), clientX: 0, clientY: 0, dataTransfer: { getData: () => 'no-such-node' } } as unknown as DragEvent)
    expect(types()).toEqual(['add'])
    h.undo()
    expect(types()).toEqual([])
  })

  it('queued pointer drops land at their points; tap-to-add cascades from the centre', async () => {
    run(() => useNodeDrop({ project, shown: () => true }))
    ui.requestNodeDrop('add', 300, 200, { b: 4 })
    await nextTick()
    expect(flows.activeFlow!.nodes[0].position).toEqual({ x: 300, y: 200 })
    expect(flows.activeFlow!.nodes[0].data.b).toBe(4)
    ui.requestNodeAdd('add')
    await nextTick()
    ui.requestNodeAdd('constant', { value: 9 })
    await nextTick()
    // happy-dom's pane measures 0×0: centre (0,0), then 36px down-right for the next
    expect(flows.activeFlow!.nodes.slice(1).map((n) => n.position)).toEqual([{ x: 0, y: 0 }, { x: 36, y: 36 }])
    expect(flows.activeFlow!.nodes[2].data.value).toBe(9)
    expect(ui.pendingNodeAdds).toEqual([])
    expect(ui.pendingNodeDrops).toEqual([])
  })

  it('a few nodes wired together go in the middle too, selected, as one step', async () => {
    const h = run(() => useFlowHistory())
    run(() => useNodeDrop({ project: ({ x, y }) => ({ x: x + 1000, y: y + 500 }), shown: () => true }))
    ui.requestNodeGroupAdd({
      name: 'pair',
      nodes: [{ id: 'one', nodeType: 'constant', position: { x: 0, y: 0 }, data: { value: 4 } }, { id: 'two', nodeType: 'add', position: { x: 280, y: 48 } }],
      edges: [{ source: 'one', sourceHandle: 'value', target: 'two', targetHandle: 'a' }],
    })
    await nextTick()
    const nodes = flows.activeFlow!.nodes
    expect(nodes.map((n) => n.position)).toEqual([{ x: 860, y: 476 }, { x: 1140, y: 524 }])
    expect([nodes[0].data.value, nodes[1].data.label]).toEqual([4, 'Add'])
    expect(flows.activeFlow!.edges).toHaveLength(1)
    expect(ui.selectedNodes).toEqual(nodes.map((n) => n.id))
    h.undo()
    expect(types()).toEqual([])
  })

  it('what was asked for waits until the canvas is on screen, and is added once', async () => {
    const shown = ref(false)
    ui.requestNodeAdd('add')
    run(() => useNodeDrop({ project, shown: () => shown.value }))
    ui.requestNodeAdd('constant')
    await nextTick()
    expect(types()).toEqual([])
    shown.value = true
    await nextTick()
    expect(types()).toEqual(['add', 'constant'])
    shown.value = false
    await nextTick()
    shown.value = true
    await nextTick()
    expect(types()).toEqual(['add', 'constant'])
  })
})

describe('wire-drop suggestions', () => {
  it('a wire dropped on empty canvas offers fitting nodes; picking adds one wired, as one step', () => {
    const w = run(() => useWireSuggestions({ project }))
    const h = run(() => useFlowHistory())
    const k = flows.addNode('constant', { x: 0, y: 0 })!
    w.onStart({ nodeId: k.id, handleId: 'value', handleType: 'source' })
    w.onEnd({ clientX: 400, clientY: 300 } as MouseEvent)
    const offer = w.wireSuggest.value!
    expect(offer.items.length).toBeGreaterThan(0)
    expect(offer.origin).toMatchObject({ nodeId: k.id, handleId: 'value', direction: 'source', flowPosition: { x: 400, y: 280 } })
    const pick = offer.items.find((i) => i.nodeType === 'add')!
    w.pickWireSuggestion(pick)
    expect(w.wireSuggest.value).toBeNull()
    const added = flows.activeFlow!.nodes[1]
    expect(added.data.nodeType).toBe('add')
    expect(flows.activeFlow!.edges.map((e) => [e.source, e.target, e.targetHandle])).toEqual([[k.id, added.id, pick.port.id]])
    expect(ui.selectedNodes).toEqual([added.id])
    h.undo()
    expect(types()).toEqual(['constant'])
  })

  it('a wire that made a connection, or dropped on a node, offers nothing', () => {
    const w = run(() => useWireSuggestions({ project }))
    const k = flows.addNode('constant', { x: 0, y: 0 })!
    w.onStart({ nodeId: k.id, handleId: 'value', handleType: 'source' })
    w.onConnected()
    w.onEnd({ clientX: 400, clientY: 300 } as MouseEvent)
    expect(w.wireSuggest.value).toBeNull()
    document.body.innerHTML = '<div class="vue-flow__node" style="position:fixed;inset:0"></div>'
    const el = document.querySelector('.vue-flow__node')!
    const spy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(el)
    w.onStart({ nodeId: k.id, handleId: 'value', handleType: 'source' })
    w.onEnd({ clientX: 10, clientY: 10 } as MouseEvent)
    expect(w.wireSuggest.value).toBeNull()
    spy.mockRestore()
  })

  it('an input dragged out places the new node to the left, wired into it', () => {
    const w = run(() => useWireSuggestions({ project }))
    const a = flows.addNode('add', { x: 0, y: 0 })!
    w.openWireSuggestions({ nodeId: a.id, handleId: 'a', handleType: 'target' }, { clientX: 400, clientY: 300 })
    expect(w.wireSuggest.value!.origin.flowPosition).toEqual({ x: 230, y: 280 })
    const pick = w.wireSuggest.value!.items.find((i) => i.nodeType === 'constant')!
    w.pickWireSuggestion(pick)
    const added = flows.activeFlow!.nodes[1]
    expect(flows.activeFlow!.edges.map((e) => [e.source, e.sourceHandle, e.target, e.targetHandle])).toEqual([[added.id, pick.port.id, a.id, 'a']])
  })
})

describe('example flows', () => {
  const showWhole = vi.fn()
  beforeEach(() => { vi.clearAllMocks() })
  const vf = () => ({ project, viewport: { value: { x: 0, y: 0, zoom: 1 } } })

  it('starting an empty flow from one is one step, shown whole, with its steps', () => {
    const p = run(() => useSnippetPlacement(vf() as never, { showWhole, shown: () => true }))
    const h = run(() => useFlowHistory())
    const first = flowSnippets.find((s) => s.id === STARTER_FLOW_IDS[0])!
    p.startFrom(first.id)
    expect(flows.activeFlow!.nodes.length).toBe(first.nodes.length)
    expect(showWhole).toHaveBeenCalledOnce()
    expect(ui.selectedNodes).toEqual([])
    h.undo()
    expect(flows.activeFlow!.nodes).toEqual([])
  })

  it('a "wire" step does not tick itself when the example lands in a flow that had wires', () => {
    const p = run(() => useSnippetPlacement(vf() as never, { showWhole, shown: () => true }))
    const t = flows.insertSubgraph(
      [{ id: 'x1', nodeType: 'trigger', position: { x: 0, y: 0 }, data: {} }, { id: 'x2', nodeType: 'counter', position: { x: 300, y: 0 }, data: {} }],
      [{ id: 'xe', source: 'x1', sourceHandle: 'trigger', target: 'x2', targetHandle: 'increment' }],
    )
    expect(t.edgeIds).toHaveLength(1)
    const withWireStep = flowSnippets.find((s) => s.steps?.some((st) => typeof st === 'object' && 'wire' in st.check))!
    expect(withWireStep).toBeTruthy()
    p.startFrom(withWireStep.id)
    expect(ui.snippetSteps!.tracking!.edgeIds).toContain(t.edgeIds[0])
  })

  it('placement: the outline follows the example, and Esc cancels', async () => {
    const p = run(() => useSnippetPlacement(vf() as never, { showWhole, shown: () => true }))
    const snip = flowSnippets[0]
    ui.placingSnippetId = snip.id
    await nextTick()
    expect(p.placementGhost.value!.rects).toHaveLength(snip.nodes.length)
    expect(document.body.classList.contains('latch-placing-snippet')).toBe(true)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(ui.placingSnippetId).toBeNull()
    await nextTick()
    expect(document.body.classList.contains('latch-placing-snippet')).toBe(false)
    expect(flows.activeFlow!.nodes).toEqual([])
  })

  it('the placing press drops it there, selected, and nothing of that press reaches the canvas', async () => {
    const p = run(() => useSnippetPlacement(vf() as never, { showWhole, shown: () => true }))
    const canvas = document.querySelector('.flow-canvas')!, reached: string[] = []
    document.elementFromPoint = () => canvas
    for (const type of ['click', 'contextmenu', 'pointerdown']) canvas.addEventListener(type, () => reached.push(type))
    const send = async (type: string, button = 0) => {
      const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 400, clientY: 300, button })
      canvas.dispatchEvent(e)
      await nextTick()
      return e.defaultPrevented
    }

    ui.placingSnippetId = flowSnippets[0].id
    await nextTick()
    await send('pointermove')
    expect(p.placePointer.value).toEqual({ x: 400, y: 300 })
    await send('pointerdown')
    expect(p.placingSnippet.value).toBeNull()
    expect(ui.selectedNodes).toEqual(flows.activeFlow!.nodes.map((n) => n.id))
    await send('click')
    expect(reached).toEqual([])
    await send('click')
    expect(reached).toEqual(['click'])

    // A right press cancels, without the browser's menu; the next press is the canvas's again.
    const count = flows.activeFlow!.nodes.length
    ui.placingSnippetId = flowSnippets[0].id
    await nextTick()
    await send('pointerdown', 2)
    expect(await send('contextmenu', 2)).toBe(true)
    expect(p.placingSnippet.value).toBeNull()
    expect(flows.activeFlow!.nodes).toHaveLength(count)
    await send('pointerdown', 2)
    expect(await send('contextmenu', 2)).toBe(false)
    expect(reached).toEqual(['click', 'pointerdown', 'contextmenu'])
  })

  it('open as a new flow: a tab named after the example, holding it', async () => {
    run(() => useSnippetPlacement(vf() as never, { showWhole, shown: () => true }))
    const snip = flowSnippets[0]
    ui.requestOpenSnippet(snip.id)
    await nextTick()
    expect(flows.activeFlow!.name).toBe(snip.name)
    expect(flows.activeFlow!.nodes.length).toBe(snip.nodes.length)
    // the same one again is another copy
    ui.requestOpenSnippet(snip.id)
    await nextTick()
    expect(flows.flows.filter((f) => f.name.startsWith(snip.name))).toHaveLength(2)
  })

  it('asked for from another view, both wait for the canvas', async () => {
    const shown = ref(false)
    const p = run(() => useSnippetPlacement(vf() as never, { showWhole, shown: () => shown.value }))
    ui.beginSnippetPlacement(flowSnippets[0].id)
    ui.requestOpenSnippet(flowSnippets[1].id)
    window.dispatchEvent(new PointerEvent('pointerdown', { button: 0 }))
    await nextTick()
    expect(p.placingSnippet.value).not.toBeNull()
    expect(flows.activeFlow!.name).toBe('T')
    shown.value = true
    await nextTick()
    expect(document.body.classList.contains('latch-placing-snippet')).toBe(true)
    expect(flows.activeFlow!.name).toBe(flowSnippets[1].name)
  })
})
