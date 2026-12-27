/** What a phone sees and may set: the panel's tiles only, each value as its control can hold it. */
import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { initializeNodeRegistry } from '@/registry'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { useControlPanelStore } from '@/stores/controlPanel'
import { acceptable, allowed, letGo, sharedPanel } from '@/services/remote/share'
import { emptyControllerState } from '@/services/input/controllerState'

let flows: ReturnType<typeof useFlowsStore>
let flow: string
const add = (type: string, data: Record<string, unknown> = {}) => flows.addNode(type, { x: 0, y: 0 }, data)!.id

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  initializeNodeRegistry()
  flows = useFlowsStore()
  flow = flows.createFlow('Show').id
})

describe('what a phone sees', () => {
  it("is each tile's own values, and nothing else on the node or in the flow", () => {
    const slider = add('slider', { value: 0.3, _secretNote: 'x' })
    const knob = add('knob', { value: 0.2, min: 100, max: 800, label: 'Cutoff' })
    add('http-request', { url: 'https://example.test/private' })
    const shared = sharedPanel()!
    expect([...shared.nodes.keys()]).toEqual([slider, knob])
    expect(shared.nodes.get(slider)!.data).toEqual({ label: 'Slider', value: 0.3 })
    expect(shared.nodes.get(knob)!.data).toEqual({ label: 'Cutoff', value: 0.2, min: 100, max: 800 })
    expect(JSON.stringify([shared.panel, ...shared.nodes.values(), ...shared.definitions.values()])).not.toMatch(/private|secretNote/)
  })

  it('leaves out hidden tiles, pictures, and exposed controls a phone has no business with', () => {
    const useDef = (over: Partial<NodeDefinition>) => useNodesStore().register({
      id: 'x', name: 'X', version: '1', category: 'inputs', description: '', icon: '', platforms: ['web'], inputs: [], outputs: [], controls: [], ...over,
    })
    useDef({ id: 'mixed', name: 'Mixed', controls: [
      { id: 'level', type: 'slider', label: 'Level', default: 1, props: { min: 0, max: 2 } },
      { id: 'apiKey', type: 'text', label: 'API key', default: '' },
      { id: 'script', type: 'code', label: 'Script', default: '' },
      { id: 'device', type: 'select', label: 'Device', default: '', props: { deviceType: 'audio-input' } },
      { id: 'file', type: 'asset-picker', label: 'File', default: null },
    ] })
    const panel = useControlPanelStore()
    const node = add('mixed', { apiKey: 'sk-1234', script: 'alert(1)' })
    for (const id of ['level', 'apiKey', 'script', 'device', 'file']) panel.exposeControl(node, id, id, { flowId: flow })
    const hidden = add('slider', { value: 1 })
    panel.ensureControlLayouts([{ key: hidden }], 12) // as the open panel does
    panel.setTileHidden(hidden, true, { flowId: flow })
    add('oscilloscope')
    add('main-output')
    const shared = sharedPanel()!
    expect([...shared.nodes.keys()]).toEqual([node])
    expect(shared.nodes.get(node)!.data).toEqual({ label: 'Mixed', level: 1 })
    expect(shared.panel.exposed.map((e) => e.controlId)).toEqual(['level'])
    expect(shared.definitions.get('mixed')!.controls.map((c) => c.id)).toEqual(['level'])
    expect(allowed(flow, node, { level: 1.5, apiKey: 'mine', script: 'x', device: 'mic', file: 'y', nodeType: 'function' })).toEqual({ level: 1.5 })
    expect(allowed(flow, hidden, { value: 0 })).toEqual({})
  })

  it("doesn't take a custom node's word for what its tile shows or sets", () => {
    useNodesStore().register({
      id: 'theirs', name: 'Theirs', version: '1', category: 'custom', description: '', icon: '', platforms: ['web'], inputs: [], outputs: [],
      controls: [
        { id: 'level', type: 'slider', label: 'Level', default: 1, props: { min: 0, max: 2 } },
        { id: 'apiKey', type: 'text', label: 'API key', default: '' },
      ],
      performance: { sets: ['level', 'apiKey', 'nodeType'], shows: ['apiKey'] },
    })
    const node = add('theirs', { apiKey: 'sk-1234' })
    expect(sharedPanel()!.nodes.get(node)!.data).toEqual({ label: 'Theirs', level: 1 })
    expect(allowed(flow, node, { level: 2, apiKey: 'mine', nodeType: 'function' })).toEqual({ level: 2 })
  })

  it('is nothing with no flow open', () => {
    flows.activeFlowId = null
    expect(sharedPanel()).toBeNull()
  })
})

describe('what a phone may set', () => {
  it("is what its tile sets, as the control can hold it, on the flow it's showing", () => {
    const slider = add('slider', { value: 0.5 })
    const pad = add('xy-pad')
    const knob = add('knob', { min: 100, max: 800 })
    expect(allowed(flow, slider, { value: 7 })).toEqual({ value: 1 })
    expect(allowed(flow, slider, { value: 'high' })).toEqual({})
    expect(allowed(flow, pad, { normalizedX: 0.2, normalizedY: -3, minX: 9 })).toEqual({ normalizedX: 0.2, normalizedY: expect.any(Number) })
    expect(allowed(flow, knob, { value: 0.4, max: 9999 })).toEqual({ value: 0.4 }) // shown, not set
    expect(allowed('another flow', slider, { value: 0 })).toEqual({})
    expect(allowed(flow, 'no such node', { value: 0 })).toEqual({})
    for (const junk of [null, 'x', 3, []]) expect(allowed(flow, slider, junk)).toEqual({})
  })

  it('includes what is played, checked by shape', () => {
    const trigger = add('trigger')
    const keys = add('keyboard')
    const pad = add('gamepad-visual')
    expect(allowed(flow, trigger, { value: true, outputType: 'string' })).toEqual({ value: true })
    expect(allowed(flow, trigger, { value: 1 })).toEqual({})
    expect(allowed(flow, keys, { note: 60, velocity: 300, gate: true, noteOn: true, numKeys: 1 })).toEqual({ note: 60, velocity: 127, gate: true, noteOn: true })
    expect(allowed(flow, keys, { note: 60.5 })).toEqual({})
    const state = allowed(flow, pad, { interactive: { connected: true, buttons: { a: 9, evil: 1 }, axes: { lx: -4, ly: 'x' } } }).interactive
    expect(state).toEqual({ ...emptyControllerState(), connected: true, buttons: { ...emptyControllerState().buttons, a: 1 }, axes: { lx: -1, ly: 0, rx: 0, ry: 0 } })
  })

  it('checks every control type a phone can draw', () => {
    const ok = (type: string, value: unknown, props?: Record<string, unknown>) => acceptable({ type, props }, value)
    expect(ok('number', 5, { min: 0, max: 3 })).toBe(3)
    expect(ok('number', NaN)).toBeUndefined()
    expect(ok('toggle', 'true')).toBeUndefined()
    expect(ok('select', 'b', { options: ['a', 'b'] })).toBe('b')
    expect(ok('select', 2, { options: [{ value: 1 }, { value: 2 }] })).toBe(2)
    expect(ok('select', 'c', { options: ['a', 'b'] })).toBeUndefined()
    expect(ok('select', 'mic', { deviceType: 'audio-input', options: ['mic'] })).toBeUndefined()
    expect(ok('text', 'x'.repeat(20_000))).toBeUndefined()
    expect(ok('data', [0, 1, 'x'])).toBeUndefined()
    expect(ok('code', 'x')).toBeUndefined()
  })
})

describe('letting go', () => {
  it('undoes what holds, and only that', () => {
    expect(letGo('trigger', { value: true })).toEqual({ value: false })
    expect(letGo('trigger', { value: false })).toBeNull()
    expect(letGo('keyboard', { note: 60, gate: true, noteOn: true })).toEqual({ gate: false, noteOn: false })
    expect(letGo('slider', { value: 1 })).toBeNull()
    const pad = emptyControllerState()
    expect(letGo('gamepad-visual', { interactive: pad })).toBeNull()
    expect(letGo('gamepad-visual', { interactive: { ...pad, connected: true, axes: { ...pad.axes, lx: 0.5 } } })).toEqual({ interactive: { ...pad, connected: true } })
  })
})
