/**
 * The editor's selection and subflow actions (EditorView, refactor 3.4): delete, copy, cut, paste,
 * duplicate, the window paste event, and make / open / unpack a subflow. Each edit is one undo step
 * that takes back exactly that edit.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { effectScope } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { useNodesStore } from '@/stores/nodes'
import { allNodes } from '@/registry'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { useClipboardActions } from '@/composables/useClipboardActions'
import { useSubflowActions } from '@/composables/useSubflowActions'

let flows: ReturnType<typeof useFlowsStore>
let ui: ReturnType<typeof useUIStore>
let edgeSel: string[]
let showError: ReturnType<typeof vi.fn>

function setup() {
  const scope = effectScope()
  return scope.run(() => {
    const clip = useClipboardActions({ selectedEdgeIds: () => edgeSel, getViewport: () => ({ x: -100, y: -50, zoom: 2 }) })
    const sub = useSubflowActions({ showError, selectOnCanvas: clip.selectOnCanvas })
    return { clip, sub, h: useFlowHistory() }
  })!
}

beforeEach(() => {
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
  flows = useFlowsStore()
  ui = useUIStore()
  flows.createFlow('T')
  edgeSel = []
  showError = vi.fn()
})

/** k → add → monitor, wired. */
function chain() {
  const k = flows.addNode('constant', { x: 0, y: 0 }, { value: 2 })!
  const a = flows.addNode('add', { x: 200, y: 40 })!
  const m = flows.addNode('monitor', { x: 400, y: 0 })!
  flows.addEdge(k.id, 'value', a.id, 'a')
  flows.addEdge(a.id, 'result', m.id, 'value')
  return { k: k.id, a: a.id, m: m.id }
}
const types = () => flows.activeFlow!.nodes.map((n) => n.data.nodeType)
const snapshot = () => JSON.parse(JSON.stringify({ nodes: flows.activeFlow!.nodes, edges: flows.activeFlow!.edges }))

describe('selection actions', () => {
  it('delete removes the selected nodes and wires in one undo step, and clears the inspector', () => {
    const { clip, h } = setup()
    const { a, m } = chain()
    const before = snapshot()
    ui.selectNodes([a])
    ui.setInspectedNode(a)
    edgeSel = [flows.activeFlow!.edges.find((e) => e.target === m)!.id]
    clip.deleteSelected()
    expect(types()).toEqual(['constant', 'monitor'])
    expect(flows.activeFlow!.edges).toEqual([])
    expect(ui.selectedNodes).toEqual([])
    expect(ui.inspectedNode).toBeNull()
    h.undo()
    expect(snapshot()).toEqual(before)
  })

  it('nothing selected: delete does nothing and records nothing', () => {
    const { clip, h } = setup()
    chain()
    clip.deleteSelected()
    expect(types()).toHaveLength(3)
    expect(h.canUndo.value).toBe(false)
  })

  it('copy then paste: the nodes and their inner wire, at the view, selected; each paste steps further', () => {
    const { clip, h } = setup()
    const { k, a } = chain()
    ui.selectNodes([k, a])
    clip.copySelectedNodes()
    expect(clip.clipboard.value!.nodes.map((n) => n.position)).toEqual([{ x: 0, y: 0 }, { x: 200, y: 40 }])
    expect(clip.clipboard.value!.edges).toHaveLength(1) // the wire to the monitor crosses out: left behind
    clip.pasteNodes()
    const pasted = flows.activeFlow!.nodes.slice(3)
    expect(pasted.map((n) => n.data.nodeType)).toEqual(['constant', 'add'])
    // view at (-100,-50) zoom 2 → base (150, 125), plus the 20px offset
    expect(pasted.map((n) => n.position)).toEqual([{ x: 170, y: 145 }, { x: 370, y: 185 }])
    expect(pasted[0].data.label).toBe(useNodesStore().getDefinition('constant')!.name)
    expect(flows.activeFlow!.edges.filter((e) => e.source === pasted[0].id && e.target === pasted[1].id)).toHaveLength(1)
    expect(ui.selectedNodes).toEqual(pasted.map((n) => n.id))
    expect(flows.activeFlow!.nodes.filter((n) => (n as { selected?: boolean }).selected).map((n) => n.id)).toEqual(pasted.map((n) => n.id))
    clip.pasteNodes()
    expect(flows.activeFlow!.nodes[5].position).toEqual({ x: 190, y: 165 })
    h.undo()
    h.undo()
    expect(types()).toEqual(['constant', 'add', 'monitor'])
  })

  it('cut copies, removes the selection in one step, and paste puts it back', () => {
    const { clip, h } = setup()
    const { a } = chain()
    ui.selectNodes([a])
    clip.cutSelectedNodes()
    expect(types()).toEqual(['constant', 'monitor'])
    expect(ui.selectedNodes).toEqual([])
    clip.pasteNodes()
    expect(types()).toEqual(['constant', 'monitor', 'add'])
    h.undo()
    h.undo()
    expect(types()).toEqual(['constant', 'add', 'monitor'])
    expect(flows.activeFlow!.edges).toHaveLength(2)
  })

  it('duplicate copies in place, offset 20, with the inner wires, selected', () => {
    const { clip, h } = setup()
    const { k, a } = chain()
    ui.selectNodes([k, a])
    clip.duplicateSelectedNodes()
    const dup = flows.activeFlow!.nodes.slice(3)
    expect(dup.map((n) => n.position)).toEqual([{ x: 20, y: 20 }, { x: 220, y: 60 }])
    expect(flows.activeFlow!.edges).toHaveLength(3)
    expect(ui.selectedNodes).toEqual(dup.map((n) => n.id))
    h.undo()
    expect(types()).toHaveLength(3)
  })

  it('the paste event: flow JSON is left to the library, inputs are left alone, else copied nodes paste', async () => {
    const { clip } = setup()
    const { k } = chain()
    ui.selectNodes([k])
    clip.copySelectedNodes()
    const ev = (text: string, target: EventTarget | null = document.body) => {
      const e = { target, clipboardData: { getData: () => text }, preventDefault: vi.fn() } as unknown as ClipboardEvent
      return e
    }
    const input = document.createElement('input')
    const inInput = ev('x', input)
    await clip.onPaste(inInput)
    expect(inInput.preventDefault).not.toHaveBeenCalled()
    expect(types()).toHaveLength(3)
    const plain = ev('hello')
    await clip.onPaste(plain)
    expect(plain.preventDefault).toHaveBeenCalled()
    expect(types()).toHaveLength(4)
  })
})

describe('subflow actions', () => {
  it('make from selection: needs a selection, opens the dialog, makes the subflow on confirm in one step', () => {
    const { sub, h } = setup()
    const { a, m } = chain()
    const before = snapshot()
    sub.createSubflowFromSelection()
    expect(showError).toHaveBeenCalledWith('Select at least one node to create a subflow')
    ui.selectNodes([a, m])
    sub.createSubflowFromSelection()
    expect(sub.subflowNameModal.value).toEqual({ visible: true, name: 'My Subflow', nodeIds: [a, m], request: 1 })
    sub.subflowNameModal.value.name = '   '
    sub.confirmSubflowName()
    expect(sub.subflowNameModal.value.visible).toBe(true) // blank name: stays open
    sub.subflowNameModal.value.name = ' zz sub '
    sub.confirmSubflowName()
    expect(sub.subflowNameModal.value.visible).toBe(false)
    expect(types()).toEqual(['constant', 'subflow'])
    expect(flows.flows.find((f) => f.name === 'zz sub')?.isSubflow).toBe(true)
    const inst = flows.activeFlow!.nodes[1].id
    expect(ui.selectedNodes).toEqual([inst])
    h.undo()
    expect(snapshot()).toEqual(before)
  })

  it('cancel closes the dialog and makes nothing', () => {
    const { sub } = setup()
    const { a } = chain()
    ui.selectNodes([a])
    sub.createSubflowFromSelection()
    sub.cancelSubflowName()
    expect(sub.subflowNameModal.value.visible).toBe(false)
    expect(types()).toHaveLength(3)
  })

  it('open and unpack need exactly one subflow instance selected', () => {
    const { sub, h } = setup()
    const { k, a, m } = chain()
    sub.editSelectedSubflow()
    expect(showError).toHaveBeenLastCalledWith('Select a single subflow instance to edit')
    ui.selectNodes([k])
    sub.editSelectedSubflow()
    expect(showError).toHaveBeenLastCalledWith('Selected node is not a subflow')
    sub.unpackSelectedSubflow()
    expect(showError).toHaveBeenLastCalledWith('Selected node is not a subflow')
    ui.selectNodes([a, m])
    sub.createSubflowFromSelection()
    sub.subflowNameModal.value.name = 'S'
    sub.confirmSubflowName()
    const main = flows.activeFlow!.id
    const inst = flows.activeFlow!.nodes[1].id
    sub.editSelectedSubflow()
    expect(flows.activeFlow!.name).toBe('S')
    flows.setActiveFlow(main)
    ui.selectNodes([inst])
    sub.unpackSelectedSubflow()
    expect(types()).toEqual(['constant', 'add', 'monitor'])
    const back = flows.activeFlow!.nodes.slice(1).map((n) => n.id)
    expect(ui.selectedNodes).toEqual(back)
    h.undo()
    expect(types()).toEqual(['constant', 'subflow'])
  })
})
