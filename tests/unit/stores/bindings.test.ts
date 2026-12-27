import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { nextTick } from 'vue'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { useRuntimeStore } from '@/stores/runtime'
import { useBindingsStore, COMMIT_MS } from '@/stores/bindings'
import { getOverrides, clearAllOverrides } from '@/engine/overrides'
import { registerNodeActions } from '@/engine/nodeActions'
import { __setMidiAccessForTest } from '@/services/midi/midi'
import { FakeAccess, FakePort, settle } from '../../helpers/fakeMidi'

const def = {
  id: 'bind-probe', name: 'Probe', version: '1', category: 'debug', description: '', icon: 'x', platforms: ['web'], inputs: [], outputs: [],
  controls: [
    { id: 'amount', type: 'slider', label: 'Amount', default: 0, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'on', type: 'toggle', label: 'On', default: false },
    { id: 'note', type: 'text', label: 'Note', default: '' },
  ],
  ui: { rows: [{ widgets: [{ type: 'button', bind: 'fire', label: 'Fire now' }] }] },
} as unknown as NodeDefinition
const fired = vi.fn()
registerNodeActions('bind-probe', { fire: (nodeId) => { fired(nodeId) } })

let access: FakeAccess
let pad: FakePort
let stop: () => void
let flows: ReturnType<typeof useFlowsStore>
let store: ReturnType<typeof useBindingsStore>
let nodeId: string

const key = (code: string, type: 'keydown' | 'keyup' = 'keydown', init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent(type, { code, key: code.replace(/^Key/, '').toLowerCase(), bubbles: true, cancelable: true, ...init })
  window.dispatchEvent(e)
  return e
}
const data = () => flows.activeFlow!.nodes.find((n) => n.id === nodeId)!.data as Record<string, unknown>

beforeEach(async () => {
  setActivePinia(createPinia())
  access = new FakeAccess()
  pad = access.plug(new FakePort('p', 'Pad Controller', 'input'))
  __setMidiAccessForTest(async () => access as never)
  useNodesStore().register(def)
  flows = useFlowsStore()
  flows.setActiveFlow(flows.createFlow('Mapped').id)
  nodeId = flows.addNode('bind-probe', { x: 0, y: 0 })!.id
  store = useBindingsStore()
  stop = store.start()
  await settle()
  fired.mockClear()
})
afterEach(() => { stop(); __setMidiAccessForTest(null); clearAllOverrides(); vi.useRealTimers() })

describe('MIDI learn and key mapping', () => {
  it('learns a knob with its device, and the knob then moves the control', async () => {
    store.learn({ nodeId, controlId: 'amount', kind: 'midi' })
    await settle()
    pad.receive([0xf8]) // clock: not something to learn
    pad.receive([0xb0, 21, 64])
    expect(store.learning).toBeNull()
    expect(flows.activeFlow!.bindings).toEqual([expect.objectContaining({ nodeId, controlId: 'amount', source: { kind: 'midi', device: 'Pad Controller', channel: 0, type: 'cc', number: 21 } })])
    expect(flows.activeFlow!.dirty).toBe(true)
    pad.receive([0xb0, 21, 127])
    expect(data().amount).toBe(1) // stopped: written straight to the node
  })

  it('takes a knob or a key, whichever moves first, when asked for either', async () => {
    const either = async (controlId: string, move: () => void) => {
      store.learn({ nodeId, controlId, kind: 'any' })
      await settle()
      move()
      expect(store.learning).toBeNull()
      return flows.activeFlow!.bindings!.at(-1)!.source
    }
    expect(await either('amount', () => pad.receive([0xb0, 21, 64]))).toMatchObject({ kind: 'midi', number: 21 })
    expect(await either('on', () => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF', key: 'f' })))).toMatchObject({ kind: 'key', code: 'KeyF' })
  })

  it('another LATCH tab used later takes the MIDI mappings; focusing this one takes them back', async () => {
    store.learn({ nodeId, controlId: 'amount', kind: 'midi' })
    await settle()
    pad.receive([0xb0, 21, 64])
    const other = new BroadcastChannel('latch-midi-mappings')
    other.postMessage({ type: 'claim', id: 'other-tab', focus: true }) // that tab gained focus
    await new Promise((r) => setTimeout(r, 20))
    expect(store.midiOwnedHere).toBe(false)
    pad.receive([0xb0, 21, 0])
    expect(data().amount).not.toBe(0) // the other tab applies it
    window.dispatchEvent(new Event('focus'))
    expect(store.midiOwnedHere).toBe(true)
    pad.receive([0xb0, 21, 0])
    expect(data().amount).toBe(0)
    other.close()
  })

  it('learns a key; refuses the editor keys; Escape cancels; typing in a field is left alone', () => {
    store.learn({ nodeId, controlId: 'on', kind: 'key' })
    key('KeyW')
    expect(store.learning).not.toBeNull()
    expect(store.learnError).not.toBe('')
    const e = key('KeyT')
    expect(e.defaultPrevented).toBe(true)
    expect(store.bindings.map((b) => b.source)).toEqual([{ kind: 'key', code: 'KeyT', label: 'T' }])
    key('KeyT')
    expect(data().on).toBe(true)
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyT', bubbles: true }))
    expect(data().on).toBe(true) // typing a T doesn't flip it
    input.remove()
    store.learn({ nodeId, controlId: 'amount', kind: 'key' })
    key('Escape')
    expect(store.learning).toBeNull()
  })

  it("maps a node's button to a key (a gesture), and can't map a text control", () => {
    expect(store.canBind(nodeId, 'note')).toBe(false)
    expect(store.canBindAction(nodeId, 'fire')).toBe(true)
    store.learn({ nodeId, controlId: 'fire', action: true, kind: 'key' })
    key('KeyF')
    key('KeyF')
    expect(fired).toHaveBeenCalledWith(nodeId)
    expect(store.rows()[0]).toMatchObject({ source: 'Key F', node: 'Probe', control: 'Fire now', missing: false })
  })

  it('while playing, moves through the override layer and writes the flow once the knob rests', async () => {
    store.add({ nodeId, controlId: 'amount' }, { kind: 'midi', device: '', channel: 0, type: 'cc', number: 1 })
    useRuntimeStore().start()
    vi.useFakeTimers()
    pad.receive([0xb0, 1, 127])
    pad.receive([0xb0, 1, 0])
    expect(getOverrides(nodeId)?.get('amount')).toBe(0)
    expect(data().amount).toBeUndefined() // the saved value, untouched so far
    pad.receive([0xb0, 1, 127])
    vi.advanceTimersByTime(COMMIT_MS + 10)
    expect(data().amount).toBe(1)
    expect(getOverrides(nodeId)?.has('amount')).toBeFalsy()
    // Stop writes what's still resting.
    pad.receive([0xb0, 1, 0])
    useRuntimeStore().stop()
    await nextTick()
    expect(data().amount).toBe(0)
    expect(getOverrides(nodeId)?.has('amount')).toBeFalsy()
  })

  it('re-binds to another device or any, and removes; mappings go out and come back with the file', () => {
    const b = store.add({ nodeId, controlId: 'amount' }, { kind: 'midi', device: 'Their Controller', channel: 0, type: 'cc', number: 7 })!
    pad.receive([0xb0, 7, 127])
    expect(data().amount).toBeUndefined() // not their controller
    store.update(b.id, { device: '' })
    pad.receive([0xb0, 7, 127])
    expect(data().amount).toBe(1)

    const json = flows.exportFlow(flows.activeFlowId!)
    expect(JSON.parse(json).flow.bindings).toEqual([{ id: b.id, nodeId, controlId: 'amount', source: { kind: 'midi', device: '', channel: 0, type: 'cc', number: 7 } }])
    // The copy's node has a new id (the original is open), and its mapping follows it.
    const copy = flows.getFlowById(flows.importFlows(json, { codePolicy: 'trust' }).flowIds![0])!
    expect(copy.bindings).toEqual([{ ...flows.activeFlow!.bindings![0], id: expect.any(String), nodeId: copy.nodes[0].id }])
    expect(copy.nodes[0].id).not.toBe(nodeId)

    store.remove(b.id)
    expect(flows.activeFlow!.bindings).toBeUndefined()
  })

  it('learns a key while the right-clicked control has focus, and bound keys work from sliders (review 1.8.1)', () => {
    const range = document.createElement('input')
    range.type = 'range'
    const num = document.createElement('input')
    num.type = 'number'
    document.body.append(range, num)
    num.focus()
    store.learn({ nodeId, controlId: 'on', kind: 'key' })
    const e = new KeyboardEvent('keydown', { code: 'KeyG', key: 'g', bubbles: true, cancelable: true })
    num.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(true) // not typed into the field
    expect(store.bindings.map((b) => b.source)).toEqual([{ kind: 'key', code: 'KeyG', label: 'G' }])
    range.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG', bubbles: true, cancelable: true }))
    expect(data().on).toBe(true) // a focused slider doesn't swallow the mapping
    num.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG', bubbles: true, cancelable: true }))
    expect(data().on).toBe(true) // typing in a number field does
    range.remove()
    num.remove()
  })
})
