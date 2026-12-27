/** The phone's page: the real Control Panel over what the computer shared, and what it sends back. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'

// The phone's page opens no library, and loads no 3D or audio engine to show a few faders.
vi.hoisted(() => { window.history.replaceState(null, '', '/remote') })
vi.mock('three', () => { throw new Error('three on the phone’s page') })
vi.mock('tone', () => { throw new Error('tone on the phone’s page') })

import ControlPanelView from '@/views/ControlPanelView.vue'
import { createMirror } from '@/remote/mirror'
import { isRemotePage } from '@/remote/route'
import { phoneName } from '@/remote/phoneName'
import { databaseName } from '@/services/storageScope'
import { useFlowsStore } from '@/stores/flows'
import { useRuntimeStore } from '@/stores/runtime'
import { useControlPanelStore } from '@/stores/controlPanel'
import type { FromComputer, FromPhone } from '@/services/remote/protocol'
import type { SharedPanel } from '@/services/remote/share'

vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })

let sent: Array<[string | null, FromPhone]>
let mirror: ReturnType<typeof createMirror>
let w: VueWrapper | null = null

const definition = (id: string): FromComputer => ({
  t: 'definition', definition: { id, name: id, version: '1', category: 'inputs', description: '', icon: '', platforms: ['web'], inputs: [], outputs: [], controls: [], performance: {} },
})
const node = (id: string, type: string, data: Record<string, unknown>): FromComputer => ({ t: 'node', node: { id, type, data: { label: `My ${type}`, ...data } } })
const panel = (nodes: string[], over: Partial<SharedPanel> = {}): FromComputer => ({
  t: 'panel', panel: { flow: 'f1', name: 'Show', nodes, layout: [], exposed: [], scenes: [], ...over },
})
const pointer = (type: string, init: PointerEventInit) => new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, ...init })
async function show(...ms: FromComputer[]) {
  for (const m of ms) mirror.take(m)
  w ??= mount(ControlPanelView, { props: { player: true }, attachTo: document.body })
  await flushPromises()
  return w
}

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  sent = []
  mirror = createMirror((key, m) => sent.push([key, m]))
})
afterEach(() => {
  w?.unmount()
  w = null
  mirror.stop()
  document.body.innerHTML = ''
})

describe("the phone's page", () => {
  it('is at /remote, on the web, and has no storage to open', () => {
    expect(isRemotePage({ pathname: '/remote' })).toBe(true)
    expect(isRemotePage({ pathname: '/remote/' })).toBe(true)
    expect(isRemotePage({ pathname: '/remotes' })).toBe(false)
    expect(() => databaseName()).toThrow()
  })

  it('says what it is', () => {
    const name = (userAgent: string, maxTouchPoints = 5) => phoneName({ userAgent, maxTouchPoints })
    expect(name('Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X)')).toBe('iPhone')
    expect(name('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('iPad')
    expect(name('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)).toBe('Mac')
    expect(name('Mozilla/5.0 (Linux; Android 16; Pixel) Mobile')).toBe('Android phone')
    expect(name('something')).toBe('Another device')
  })
})

describe('the mirrored panel', () => {
  it('shows the tiles, follows the computer, and sends only what is done here', async () => {
    const v = await show(definition('knob'), node('k', 'knob', { value: 0.5, min: 100, max: 800 }), panel(['k']))
    expect(v.text()).toContain('My knob')
    expect(v.get('.knob-value').text()).toBe('450.00')
    mirror.take({ t: 'value', node: 'k', control: 'value', value: 0.25 })
    mirror.take({ t: 'value', node: 'k', control: 'label', value: 'Cutoff' })
    await flushPromises()
    expect(v.get('.knob-value').text()).toBe('275.00')
    expect(v.text()).toContain('Cutoff')
    expect(sent).toEqual([])

    const dial = v.get('canvas').element
    dial.dispatchEvent(pointer('pointerdown', { clientY: 200 }))
    dial.dispatchEvent(pointer('pointermove', { clientY: 0 }))
    expect(sent).toEqual([['k:value', { t: 'set', flow: 'f1', node: 'k', values: { value: 1 } }]])
    dial.dispatchEvent(pointer('pointermove', { clientY: -50 })) // still at the top: nothing new
    expect(sent).toHaveLength(1)
  })

  it('sends every press, in order, and a stick only where it is', async () => {
    const v = await show(definition('trigger'), node('t', 'trigger', { value: false }), panel(['t']))
    v.get('.trigger-btn').element.dispatchEvent(pointer('pointerdown', {}))
    expect(sent).toEqual([[null, { t: 'set', flow: 'f1', node: 't', values: { value: true } }]])
    const flows = useFlowsStore()
    await show(definition('gamepad-visual'), node('g', 'gamepad-visual', {}), panel(['g']))
    sent.length = 0
    const at = (a: number, lx: number) => ({ connected: true, buttons: { a }, axes: { lx } })
    flows.updateNodeData('g', { interactive: at(0, 0.1) })
    flows.updateNodeData('g', { interactive: at(0, 0.4) })
    flows.updateNodeData('g', { interactive: at(1, 0.4) })
    expect(sent.map(([key]) => key)).toEqual([null, 'g:interactive', null])
  })

  it("clears a Keyboard's Note On once the flow, which runs elsewhere, has had a frame", async () => {
    await show(definition('keyboard'), node('y', 'keyboard', {}), panel(['y']))
    mirror.take({ t: 'playing', on: true, fps: 60 })
    expect(useRuntimeStore().isRunning).toBe(true)
    w!.findComponent({ name: 'PianoKeyboard' }).vm.$emit('note-on', 60, 100)
    await vi.waitFor(() => expect(sent.map(([, m]) => (m as { values: unknown }).values)).toEqual([
      { note: 60, velocity: 100, gate: true, noteOn: true }, { noteOn: false },
    ]))
    mirror.take({ t: 'playing', on: false, fps: 0 })
    expect(useRuntimeStore().isRunning).toBe(false)
  })

  it('keeps its own places for tiles the computer has not placed, and the computer’s for the rest', async () => {
    await show(definition('knob'), definition('trigger'), node('a', 'knob', {}), node('b', 'trigger', {}), panel(['a', 'b']))
    expect(w!.findAll('.control-item')).toHaveLength(2)
    await show(panel(['a', 'b'], { layout: [{ nodeId: 'a', x: 1, y: 3, w: 2, h: 2 }] }))
    const places = useControlPanelStore().tilesIn('f1')
    expect(places.find((l) => l.nodeId === 'a')).toMatchObject({ x: 1, y: 3 })
    expect(places.some((l) => l.nodeId === 'b')).toBe(true)
  })

  it('follows the computer to another flow, and to none', async () => {
    await show(definition('knob'), node('a', 'knob', { value: 0.1 }), panel(['a']))
    await show(node('b', 'knob', { value: 0.9 }), panel(['b'], { flow: 'f2', name: 'Next' }))
    const flows = useFlowsStore()
    expect(flows.flows.map((f) => [f.id, f.name, f.nodes.map((n) => n.id)])).toEqual([['f2', 'Next', ['b']]])
    await show({ t: 'panel', panel: null })
    expect(mirror.panel.value).toBeNull()
    expect(flows.activeFlow).toBeNull()
  })

  it('recalls and morphs scenes there', async () => {
    const v = await show(definition('knob'), node('a', 'knob', {}), panel(['a'], { scenes: [{ id: 's1', name: 'Low' }, { id: 's2', name: 'High' }] }))
    await v.findAll('.scene-btn')[1].trigger('click')
    expect(sent).toEqual([[null, { t: 'scene', flow: 'f1', id: 's2' }]])
    sent.length = 0
    const slider = v.get('.scenes-bar input[type="range"]')
    ;(slider.element as HTMLInputElement).value = '0.5'
    await slider.trigger('input')
    await slider.trigger('change')
    expect(sent).toEqual([['morph', { t: 'morph', flow: 'f1', a: 's1', b: 's2', amount: 0.5 }], [null, { t: 'morphed', flow: 'f1' }]])
  })
})
