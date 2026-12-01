/** Record motion (parity plan 8.3): recording a control and playing it back through the override layer. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { useRuntimeStore } from '@/stores/runtime'
import { useMotionsStore, __resetMotionsForTest } from '@/stores/motions'
import { getOverrides, clearAllOverrides } from '@/engine/overrides'

const def = {
  id: 'motion-probe', name: 'Probe', version: '1', category: 'debug', description: '', icon: 'x', platforms: ['web'], inputs: [], outputs: [],
  controls: [
    { id: 'amount', type: 'slider', label: 'Amount', default: 0, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'on', type: 'toggle', label: 'On', default: false },
    { id: 'note', type: 'text', label: 'Note', default: '' },
  ],
} as unknown as NodeDefinition

let flows: ReturnType<typeof useFlowsStore>
let store: ReturnType<typeof useMotionsStore>
let nodeId: string
const set = (id: string, v: unknown) => flows.updateNodeData(nodeId, { [id]: v })
const running = (on: boolean) => { useRuntimeStore().status = on ? 'running' : 'stopped' }

beforeEach(() => {
  setActivePinia(createPinia())
  __resetMotionsForTest()
  useNodesStore().register(def)
  flows = useFlowsStore()
  flows.setActiveFlow(flows.createFlow('Moving').id)
  nodeId = flows.addNode('motion-probe', { x: 0, y: 0 })!.id
  store = useMotionsStore()
})
afterEach(() => clearAllOverrides())

describe('record motion', () => {
  it('records numbers and switches, not text', () => {
    expect([store.canRecord(nodeId, 'amount'), store.canRecord(nodeId, 'on'), store.canRecord(nodeId, 'note')]).toEqual([true, true, false])
  })

  it('records the moves after Record and loops them while the flow plays', () => {
    store.record(nodeId, 'amount')
    store.frame(10) // still: the loop hasn't begun
    expect(store.recordingStarted).toBe(false)
    set('amount', 0.2); store.frame(11)
    set('amount', 1); store.frame(12)
    set('amount', 0.4); store.frame(13)
    const m = store.stopRecording(13)!
    expect(m.length).toBe(2)
    expect(flows.activeFlow!.dirty).toBe(true)
    expect(store.motionFor(nodeId, 'amount')).toEqual(m)
    // Not running: nothing is overridden.
    store.frame(20)
    expect(getOverrides(nodeId)?.has('amount')).toBeFalsy()
    running(true)
    store.frame(100) // a fresh loop starts here
    expect(getOverrides(nodeId)?.get('amount')).toBeCloseTo(0.2)
    store.frame(101)
    expect(getOverrides(nodeId)?.get('amount')).toBeCloseTo(1)
    expect(flows.activeFlow!.nodes[0].data.amount).toBe(0.4) // the saved value isn't touched
  })

  it('a switch plays back as on and off', () => {
    store.record(nodeId, 'on')
    set('on', true); store.frame(1)
    set('on', false); store.frame(2)
    store.stopRecording(3)
    running(true)
    store.frame(50)
    expect(getOverrides(nodeId)?.get('on')).toBe(true)
    store.frame(51.5)
    expect(getOverrides(nodeId)?.get('on')).toBe(false)
  })

  it('Stop, pause and delete give the control back its saved value', () => {
    store.record(nodeId, 'amount')
    set('amount', 0.5); store.frame(1)
    set('amount', 0.9); store.frame(2)
    const m = store.stopRecording(3)!
    running(true)
    store.frame(10)
    expect(getOverrides(nodeId)?.has('amount')).toBe(true)
    store.togglePause(m.id)
    store.frame(10.5)
    expect(getOverrides(nodeId)?.has('amount')).toBeFalsy()
    store.togglePause(m.id)
    store.frame(11)
    expect(getOverrides(nodeId)?.has('amount')).toBe(true)
    store.releaseAll() // what Stop does
    expect(getOverrides(nodeId)?.has('amount')).toBeFalsy()
    store.frame(12)
    store.remove(m.id)
    expect(getOverrides(nodeId)?.has('amount')).toBeFalsy()
    expect(store.motions).toEqual([])
  })

  it('a control that never moved keeps its old motion; re-recording replaces it', () => {
    store.record(nodeId, 'amount')
    set('amount', 0.3); store.frame(1)
    set('amount', 0.6); store.frame(2)
    const first = store.stopRecording(3)!
    store.record(nodeId, 'amount')
    store.frame(5)
    expect(store.stopRecording(6)).toBeNull()
    expect(store.motions).toEqual([first])
    store.record(nodeId, 'amount')
    set('amount', 0.1); store.frame(6)
    set('amount', 0.2); store.frame(7)
    const second = store.stopRecording(8)!
    expect(store.motions).toEqual([second])
  })
})

describe('motions are saved with the flow', () => {
  it('survive export and import, and a duplicated flow points them at its own nodes', () => {
    store.record(nodeId, 'amount')
    set('amount', 0.2); store.frame(1)
    set('amount', 0.7); store.frame(2)
    const m = store.stopRecording(3)!
    const json = flows.exportFlow(flows.activeFlowId!)
    const imported = flows.importFlow(json)!
    expect(imported.motions?.map((x) => [x.controlId, x.length, x.points])).toEqual([['amount', m.length, m.points]])
    expect(imported.nodes.some((n) => n.id === imported.motions![0].nodeId)).toBe(true)
    const copy = flows.duplicateFlow(flows.flows.find((f) => f.name === 'Moving')!.id)!
    expect(copy.motions).toHaveLength(1)
    expect(copy.motions![0].nodeId).not.toBe(nodeId)
    expect(copy.nodes.some((n) => n.id === copy.motions![0].nodeId)).toBe(true)
  })
})

describe('record motion (pre-release review fixes)', () => {
  it("re-recording a playing control doesn't take the snap back to its saved value as the first move", () => {
    store.record(nodeId, 'amount')
    set('amount', 0.5); store.frame(1)
    set('amount', 0.9); store.frame(2)
    store.stopRecording(3)
    running(true)
    store.frame(10) // playing: overridden to the loop's 0.5
    store.record(nodeId, 'amount')
    store.frame(11)
    expect(store.recordingStarted).toBe(false)
  })

  it('the engine frame plays motions (hidden page included); Pause holds them', async () => {
    const stop = store.start()
    store.record(nodeId, 'amount')
    set('amount', 0.3); store.frame(1)
    set('amount', 0.6); store.frame(2)
    store.stopRecording(3)
    running(true)
    const { collectedLifecycles } = await import('@/engine/nodeState')
    for (const l of collectedLifecycles()) l.beginFrame?.()
    expect(getOverrides(nodeId)?.has('amount')).toBe(true)
    useRuntimeStore().status = 'paused'
    expect(getOverrides(nodeId)?.has('amount')).toBe(true) // held while paused
    useRuntimeStore().status = 'stopped'
    expect(getOverrides(nodeId)?.has('amount')).toBeFalsy()
    stop()
  })
})

