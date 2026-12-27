/**
 * Characterization of ControlPanelView before it is split (refactor 3.5): editing the layout
 * (drag, resize, keyboard), the hand-built tiles (fader, XY pad, trigger), the scope loop, the
 * output tiles, and perform mode in the editor. Everything goes through the DOM, so these hold
 * whichever file owns the code.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'
import { useRuntimeStore } from '@/stores/runtime'
import { useControlPanelStore } from '@/stores/controlPanel'
import { useBindingsStore } from '@/stores/bindings'
import ControlBindMenu from '@/components/controls/ControlBindMenu.vue'

const h = vi.hoisted(() => ({
  push: vi.fn(),
  unsub: vi.fn(),
  detach: vi.fn(),
  subscribe: vi.fn(),
  attach: vi.fn(),
  draw: vi.fn(),
}))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: h.push }) }))
vi.mock('@/services/output/surface', () => ({
  drawOutputSurface: h.draw,
  peekOutputSurface: () => undefined,
  subscribeOutputSurface: h.subscribe,
}))
vi.mock('@/services/input/pointer', () => ({ attachPointerSurface: h.attach }))

import ControlPanelView from '@/views/ControlPanelView.vue'
// The panel loads these when first needed. Compiled here, so the waits below aren't for that.
import '@/components/controls/NodeView.vue'
import '@/components/controlPanel/MappedBadge.vue'
import '@/components/controlPanel/MapLayer.vue'
import { __setMidiAccessForTest } from '@/services/midi/midi'
import { registerPanelNodes } from '../../helpers/panelNodes'

vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })

const def = (id: string, name: string) => ({
  id, name, version: '1', category: 'inputs', description: '', icon: 'x', platforms: ['web'], inputs: [], outputs: [], controls: [],
}) as unknown as NodeDefinition

let w: VueWrapper | null = null
let flows: ReturnType<typeof useFlowsStore>

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  useUIStore()
  useRuntimeStore()
  registerPanelNodes()
  flows = useFlowsStore()
  flows.createFlow('Panel')
  for (const f of Object.values(h)) f.mockReset()
  h.subscribe.mockReturnValue(h.unsub)
  h.attach.mockReturnValue(h.detach)
})
afterEach(() => { w?.unmount(); w = null; document.body.innerHTML = '' })

async function open(props: Record<string, unknown> = {}) {
  w = mount(ControlPanelView, { props, attachTo: document.body })
  await flushPromises()
  return w
}
const layoutOf = (key: string) => useControlPanelStore().tilesIn(flows.activeFlow!.id).find((l) => l.nodeId === key)!
const pointer = (type: string, init: PointerEventInit) => new PointerEvent(type, { bubbles: true, button: 0, ...init })
const data = (id: string) => flows.activeFlow!.nodes.find((n) => n.id === id)!.data
const button = (label: string) => w!.findAll('button').find((b) => b.text().trim() === label)!

const mapMenu = () => document.querySelector('[role="menu"]')

describe('editing the layout', () => {
  it('a tile dragged two cells right lands there, once, on release', async () => {
    const s = flows.addNode('slider', { x: 0, y: 0 }, { value: 0.5 })!
    await open()
    expect(layoutOf(s.id)).toMatchObject({ x: 0, y: 0, w: 2, h: 4 })
    await button('Edit Layout').trigger('click')
    const tile = w!.get('.control-item').element
    tile.dispatchEvent(pointer('pointerdown', { clientX: 10, clientY: 10 }))
    window.dispatchEvent(pointer('pointermove', { clientX: 130, clientY: 10 }))
    await flushPromises()
    expect(w!.get('.control-item').classes()).toContain('dragging')
    expect((tile as HTMLElement).style.left).toBe('120px')
    expect(layoutOf(s.id).x).toBe(0) // nothing saved mid-drag
    window.dispatchEvent(pointer('pointerup', {}))
    await flushPromises()
    expect(layoutOf(s.id)).toMatchObject({ x: 2, y: 0 })
    expect(w!.get('.control-item').classes()).not.toContain('dragging')
  })

  it('the resize handle grows a tile; outside edit mode a tile is not a drag handle', async () => {
    const s = flows.addNode('slider', { x: 0, y: 0 })!
    await open()
    w!.get('.control-item').element.dispatchEvent(pointer('pointerdown', { clientX: 10, clientY: 10 }))
    window.dispatchEvent(pointer('pointermove', { clientX: 130, clientY: 130 }))
    window.dispatchEvent(pointer('pointerup', {}))
    expect(layoutOf(s.id)).toMatchObject({ x: 0, y: 0 })
    await button('Edit Layout').trigger('click')
    w!.get('.resize-handle').element.dispatchEvent(pointer('pointerdown', { clientX: 100, clientY: 200 }))
    window.dispatchEvent(pointer('pointermove', { clientX: 160, clientY: 260 }))
    await flushPromises()
    expect(w!.get('.control-item').classes()).toContain('resizing')
    window.dispatchEvent(pointer('pointerup', {}))
    await flushPromises()
    expect(layoutOf(s.id)).toMatchObject({ w: 3, h: 5 })
  })

  it('arrows move a focused tile and announce it; Shift+arrows resize it', async () => {
    const s = flows.addNode('slider', { x: 0, y: 0 })!
    await open()
    await button('Edit Layout').trigger('click')
    const tile = w!.get('.control-item')
    expect(tile.attributes('tabindex')).toBe('0')
    await tile.trigger('keydown', { key: 'ArrowDown' })
    expect(layoutOf(s.id)).toMatchObject({ x: 0, y: 1 })
    expect(w!.get('.sr-only[aria-live]').text()).toBe('Slider: column 1, row 2, 2 by 4')
    await tile.trigger('keydown', { key: 'ArrowRight', shiftKey: true })
    expect(layoutOf(s.id)).toMatchObject({ w: 3, h: 4 })
    await button('Done').trigger('click')
    await tile.trigger('keydown', { key: 'ArrowDown' })
    expect(layoutOf(s.id).y).toBe(1)
  })

  it('stops listening on the window when it closes, tiles included', async () => {
    flows.addNode('slider', { x: 0, y: 0 })
    flows.addNode('xy-pad', { x: 0, y: 0 })
    const on = vi.spyOn(window, 'addEventListener')
    const off = vi.spyOn(window, 'removeEventListener')
    await open()
    w!.unmount(); w = null
    for (const type of ['pointermove', 'pointerup', 'pointercancel']) {
      const added = on.mock.calls.filter((c) => c[0] === type).map((c) => c[1])
      const removed = off.mock.calls.filter((c) => c[0] === type).map((c) => c[1])
      expect(added.length, type).toBeGreaterThan(0)
      for (const fn of added) expect(removed, type).toContain(fn)
    }
    on.mockRestore()
    off.mockRestore()
  })
})

describe('the live output while playing', () => {
  it('is shown in a tile\'s corner only when the tile has one, never under an exposed control', async () => {
    const nodes = useNodesStore()
    nodes.register({ ...def('noise', 'Noise'), controls: [{ id: 'seed', type: 'number', label: 'Seed', default: 0 }] } as unknown as NodeDefinition)
    const lfo = flows.addNode('lfo', { x: 0, y: 0 })!
    const trig = flows.addNode('trigger', { x: 0, y: 0 })!
    const noise = flows.addNode('noise', { x: 0, y: 0 })!
    useControlPanelStore().exposeControl(noise.id, 'seed', 'Seed')
    const runtime = useRuntimeStore()
    runtime.status = 'running'
    runtime.updateNodeMetrics(lfo.id, { outputValues: { value: 0.25 } })
    runtime.updateNodeMetrics(trig.id, { outputValues: {} })
    runtime.updateNodeMetrics(noise.id, { outputValues: { value: 0.75 } })
    await open()
    const live = (cls: string) => w!.find(`.control-item.${cls} .live-value`)
    expect(live('tile-lfo').text()).toBe('0.250')
    // A trigger has no single output value: no empty chip.
    expect(live('tile-trigger').exists()).toBe(false)
    // The Noise node's output isn't the exposed Seed's value.
    expect(live('tile-exposed-control').exists()).toBe(false)
    // Editing the layout hides it.
    await button('Edit Layout').trigger('click')
    expect(live('tile-lfo').exists()).toBe(false)
  })
})

describe('the hand-built tiles', () => {
  it('fader: drag up raises the value (150px is the full range); arrows step it; not in edit mode', async () => {
    const s = flows.addNode('slider', { x: 0, y: 0 }, { value: 0.2 })!
    await open()
    const track = w!.get('.fader-track')
    track.element.dispatchEvent(pointer('pointerdown', { clientX: 0, clientY: 100 }))
    window.dispatchEvent(pointer('pointermove', { clientX: 0, clientY: 25 }))
    expect(data(s.id).value).toBeCloseTo(0.7)
    window.dispatchEvent(pointer('pointerup', {}))
    window.dispatchEvent(pointer('pointermove', { clientX: 0, clientY: 0 }))
    expect(data(s.id).value).toBeCloseTo(0.7)
    await track.trigger('keydown', { key: 'ArrowUp' }) // straight after the drag: no render between
    expect(data(s.id).value).toBe(0.71)
    await track.trigger('keydown', { key: 'End' })
    expect(data(s.id).value).toBe(1)
    await button('Edit Layout').trigger('click')
    track.element.dispatchEvent(pointer('pointerdown', { clientX: 0, clientY: 100 }))
    window.dispatchEvent(pointer('pointermove', { clientX: 0, clientY: 200 }))
    expect(data(s.id).value).toBe(1)
  })

  it('two faders held at once: each follows only the finger that pressed it', async () => {
    const a = flows.addNode('slider', { x: 0, y: 0 }, { value: 0.2 })!
    const b = flows.addNode('slider', { x: 0, y: 0 }, { value: 0.2 })!
    await open()
    const [ta, tb] = w!.findAll('.fader-track').map((t) => t.element)
    ta.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientY: 100 }))
    tb.dispatchEvent(pointer('pointerdown', { pointerId: 2, clientY: 100 }))
    window.dispatchEvent(pointer('pointermove', { pointerId: 2, clientY: 25 }))
    expect([data(a.id).value, data(b.id).value]).toEqual([0.2, expect.closeTo(0.7)])
    window.dispatchEvent(pointer('pointermove', { pointerId: 1, clientY: 70 }))
    expect([data(a.id).value, data(b.id).value]).toEqual([expect.closeTo(0.4), expect.closeTo(0.7)])
    window.dispatchEvent(pointer('pointerup', { pointerId: 2 }))
    window.dispatchEvent(pointer('pointermove', { pointerId: 1, clientY: 100 }))
    expect([data(a.id).value, data(b.id).value]).toEqual([expect.closeTo(0.2), expect.closeTo(0.7)])
    window.dispatchEvent(pointer('pointerup', { pointerId: 1 }))
  })

  it('two XY pads held at once: each follows only the finger that pressed it', async () => {
    const a = flows.addNode('xy-pad', { x: 0, y: 0 }, { normalizedX: 0.5, normalizedY: 0.5 })!
    const b = flows.addNode('xy-pad', { x: 0, y: 0 }, { normalizedX: 0.5, normalizedY: 0.5 })!
    await open()
    const rect = { left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON() {} } as DOMRect
    const [pa, pb] = w!.findAll('.control-widget .xy-pad').map((t) => t.element)
    vi.spyOn(pa, 'getBoundingClientRect').mockReturnValue(rect)
    vi.spyOn(pb, 'getBoundingClientRect').mockReturnValue(rect)
    pa.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 50, clientY: 50 }))
    pb.dispatchEvent(pointer('pointerdown', { pointerId: 2, clientX: 50, clientY: 50 }))
    window.dispatchEvent(pointer('pointermove', { pointerId: 2, clientX: 90, clientY: 10 }))
    expect([data(a.id).normalizedX, data(b.id).normalizedX]).toEqual([0.5, 0.9])
    window.dispatchEvent(pointer('pointermove', { pointerId: 1, clientX: 10, clientY: 90 }))
    expect([data(a.id).normalizedX, data(b.id).normalizedX]).toEqual([0.1, 0.9])
    window.dispatchEvent(pointer('pointerup', { pointerId: 1 }))
    window.dispatchEvent(pointer('pointerup', { pointerId: 2 }))
  })

  it('a trigger held when Edit Layout turns on is released', async () => {
    const t = flows.addNode('trigger', { x: 0, y: 0 })!
    await open()
    w!.get('.trigger-btn').element.dispatchEvent(pointer('pointerdown', {}))
    expect(data(t.id).value).toBe(true)
    await button('Edit Layout').trigger('click')
    expect(data(t.id).value).toBe(false)
  })

  it('a fader or XY pad held when Edit Layout turns on lets go (another finger taps the button)', async () => {
    const s = flows.addNode('slider', { x: 0, y: 0 }, { value: 0.2 })!
    const xy = flows.addNode('xy-pad', { x: 0, y: 0 }, { normalizedX: 0.5, normalizedY: 0.5 })!
    await open()
    const rect = { left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON() {} } as DOMRect
    const pad = w!.get('.control-widget .xy-pad').element
    vi.spyOn(pad, 'getBoundingClientRect').mockReturnValue(rect)
    w!.get('.fader-track').element.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientY: 100 }))
    pad.dispatchEvent(pointer('pointerdown', { pointerId: 2, clientX: 50, clientY: 50 }))
    window.dispatchEvent(pointer('pointerdown', { pointerId: 3 }))
    window.dispatchEvent(pointer('pointerup', { pointerId: 3 }))
    await button('Edit Layout').trigger('click')
    window.dispatchEvent(pointer('pointermove', { pointerId: 1, clientY: 25 }))
    window.dispatchEvent(pointer('pointermove', { pointerId: 2, clientX: 90, clientY: 10 }))
    expect(data(s.id).value).toBe(0.2)
    expect([data(xy.id).normalizedX, data(xy.id).normalizedY]).toEqual([0.5, 0.5])
  })

  it('XY pad: press and drag set the node\'s normalizedX and normalizedY from the point; arrows nudge', async () => {
    const p = flows.addNode('xy-pad', { x: 0, y: 0 }, { normalizedX: 0.5, normalizedY: 0.5 })!
    await open()
    const pad = w!.get('.control-widget .xy-pad') // the tile itself has the class `xy-pad` too
    vi.spyOn(pad.element, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON() {} } as DOMRect)
    pad.element.dispatchEvent(pointer('pointerdown', { clientX: 25, clientY: 25 }))
    expect([data(p.id).normalizedX, data(p.id).normalizedY]).toEqual([0.25, 0.75])
    window.dispatchEvent(pointer('pointermove', { clientX: 50, clientY: 90 }))
    expect(data(p.id).normalizedX).toBe(0.5)
    expect(data(p.id).normalizedY).toBeCloseTo(0.1)
    window.dispatchEvent(pointer('pointerup', {}))
    window.dispatchEvent(pointer('pointermove', { clientX: 0, clientY: 0 }))
    expect(data(p.id).normalizedX).toBe(0.5)
    await pad.trigger('keydown', { key: 'ArrowRight' })
    expect(data(p.id).normalizedX).toBe(0.51)
    expect(data(p.id).normalizedY).toBeCloseTo(0.1) // nudged from where the drag left it
    await pad.trigger('keydown', { key: 'ArrowUp', shiftKey: true })
    expect(data(p.id).normalizedY).toBe(0.2)
  })

  it('trigger: held while pressed, from the pointer or Space; a key repeat does nothing more', async () => {
    const t = flows.addNode('trigger', { x: 0, y: 0 }, { value: false })!
    await open()
    vi.useFakeTimers()
    try {
      const btn = w!.get('.trigger-btn')
      await btn.trigger('pointerdown')
      expect(data(t.id).value).toBe(true)
      vi.advanceTimersByTime(150)
      await btn.trigger('pointerup')
      expect(data(t.id).value).toBe(false)
      await btn.trigger('keydown', { key: ' ' })
      expect(data(t.id).value).toBe(true)
      vi.advanceTimersByTime(150)
      await btn.trigger('keyup', { key: ' ' })
      expect(data(t.id).value).toBe(false)
      await btn.trigger('keydown', { key: 'Enter', repeat: true })
      expect(data(t.id).value).toBe(false)
      // A tap (a trackpad's down and up a few ms apart, inside one frame): on for 100 ms, so a
      // frame sees it, then released, not stuck on; leaving the tile meanwhile doesn't cut it short.
      btn.element.dispatchEvent(pointer('pointerdown', {}))
      btn.element.dispatchEvent(pointer('pointerup', {}))
      btn.element.dispatchEvent(pointer('pointerleave', {}))
      expect(data(t.id).value).toBe(true)
      vi.advanceTimersByTime(99)
      expect(data(t.id).value).toBe(true)
      vi.advanceTimersByTime(1)
      expect(data(t.id).value).toBe(false)
      // Tapped as the panel closes: let go with it.
      btn.element.dispatchEvent(pointer('pointerdown', {}))
      btn.element.dispatchEvent(pointer('pointerup', {}))
      w!.unmount()
      w = null
      expect(data(t.id).value).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('tile classes', () => {
  it("a tile's class names its node type with a prefix, so a widget's own class can't style the tile", async () => {
    // `.xy-pad` and `.exposed-control` style the widgets inside; on the tile root they made XY tiles
    // position: relative (misplaced, stacked in flow) and shrank exposed tiles' padding.
    useNodesStore().register({ ...def('constant', 'Constant'), controls: [{ id: 'value', type: 'number', label: 'Value', default: 0 }] } as NodeDefinition)
    const k = flows.addNode('constant', { x: 0, y: 0 }, { value: 1 })!
    useControlPanelStore().exposeControl(k.id, 'value', 'Value')
    flows.addNode('xy-pad', { x: 0, y: 0 })
    await open()
    const roots = w!.findAll('.control-item').map((t) => t.classes())
    expect(roots.some((c) => c.includes('tile-xy-pad'))).toBe(true)
    expect(roots.some((c) => c.includes('tile-exposed-control'))).toBe(true)
    for (const c of roots) expect(c).not.toEqual(expect.arrayContaining(['xy-pad']))
    for (const c of roots) expect(c).not.toEqual(expect.arrayContaining(['exposed-control']))
    expect(w!.findAll('.control-widget .xy-pad')).toHaveLength(1)
    expect(w!.findAll('.control-widget .exposed-control')).toHaveLength(1)
  })
})

describe('scopes and outputs', () => {
  it('the scope loop runs while the flow runs, and stops on Stop and on close', async () => {
    const raf = vi.fn(() => 7)
    const caf = vi.fn()
    vi.stubGlobal('requestAnimationFrame', raf)
    vi.stubGlobal('cancelAnimationFrame', caf)
    flows.addNode('oscilloscope', { x: 0, y: 0 })!
    const rt = useRuntimeStore()
    rt.status = 'running'
    await open()
    expect(raf).toHaveBeenCalledTimes(1)
    rt.status = 'stopped'
    await flushPromises()
    expect(caf).toHaveBeenCalledWith(7)
    rt.status = 'running'
    await flushPromises()
    expect(raf).toHaveBeenCalledTimes(2)
    caf.mockClear()
    w!.unmount(); w = null
    expect(caf).toHaveBeenCalledWith(7)
    vi.unstubAllGlobals()
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  })

  it('an output tile draws the output surface when it changes and is a pointer surface; closing lets go', async () => {
    const o = flows.addNode('main-output', { x: 0, y: 0 })!
    await open()
    const canvas = w!.get('.output-canvas').element
    expect(h.subscribe).toHaveBeenCalledWith(o.id, expect.any(Function))
    expect(h.attach).toHaveBeenCalledWith(canvas, 'control-panel')
    expect(h.draw).toHaveBeenCalledWith(o.id, canvas)
    h.draw.mockClear()
    h.subscribe.mock.calls[0][1]()
    expect(h.draw).toHaveBeenCalledWith(o.id, canvas)
    w!.unmount(); w = null
    expect(h.unsub).toHaveBeenCalled()
    expect(h.detach).toHaveBeenCalled()
  })
})

describe('perform mode in the editor', () => {
  it('shows the output beside the panel; Escape ends it and goes back to the editor', async () => {
    const o = flows.addNode('main-output', { x: 0, y: 0 })!
    const ui = useUIStore()
    ui.startPerform(o.id)
    await open()
    expect(w!.find('.perform-canvas').exists()).toBe(true)
    expect(w!.find('.control-panel-header').exists()).toBe(false)
    expect(w!.get('.perform-hint').text()).toContain('Press Escape')
    expect(h.attach).toHaveBeenCalledWith(w!.get('.perform-canvas').element, 'control-panel')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(ui.performOutputId).toBeNull()
    expect(ui.viewMode).toBe('editor')
    expect(h.push).toHaveBeenCalledWith({ name: 'editor' })
  })

  it('closing the panel any other way ends perform mode and lets go of the output', async () => {
    const o = flows.addNode('main-output', { x: 0, y: 0 })!
    const ui = useUIStore()
    ui.startPerform(o.id)
    await open()
    const subscribed = h.subscribe.mock.calls.length
    expect(subscribed).toBeGreaterThan(0)
    w!.unmount(); w = null
    expect(ui.performOutputId).toBeNull()
    expect(h.unsub.mock.calls.length).toBeGreaterThanOrEqual(subscribed)
    expect(h.detach).toHaveBeenCalled()
  })
})

describe("the panel's bar", () => {
  it('in the app, one bar holds LIVE, the scenes and the layout buttons; nothing the app header has', async () => {
    flows.addNode('slider', { x: 0, y: 0 }, { value: 0.5 })
    const runtime = useRuntimeStore()
    runtime.status = 'running'
    runtime.fps = 58
    await open()
    const bar = w!.get('.cp-toolbar')
    expect(bar.get('.running-indicator').text()).toBe('LIVE 58 fps')
    expect(bar.find('.scenes-bar').exists()).toBe(true)
    expect(w!.findAll('.scenes-bar')).toHaveLength(1)
    expect(bar.text()).toContain('Edit Layout')
    // the flow's name, Play/Stop and the way to the editor are the app header's
    expect(w!.find('h1').exists()).toBe(false)
    expect(w!.text()).not.toContain('Back to Editor')
    expect(w!.find('.control-panel-footer').exists()).toBe(false)
  })

  it('in perform mode (no app header) the footer keeps Play/Stop and the scenes sit over the tiles', async () => {
    const o = flows.addNode('main-output', { x: 0, y: 0 })!
    useUIStore().startPerform(o.id)
    await open()
    expect(w!.find('.cp-toolbar').exists()).toBe(false)
    expect(w!.find('.cp-body .scenes-bar').exists()).toBe(true)
    expect(w!.get('.control-panel-footer').text()).toContain('PLAY')
  })

  it('the cells stretch to fill the width: a 374 px phone panel is 6 cells of 62⅓ px', async () => {
    vi.stubGlobal('ResizeObserver', class {
      constructor(private cb: (e: { contentRect: { width: number } }[]) => void) {}
      observe() { this.cb([{ contentRect: { width: 374 } }]) }
      disconnect() {}
    })
    try {
      const s = flows.addNode('slider', { x: 0, y: 0 }, { value: 0.5 })!
      await open()
      await flushPromises()
      const tile = w!.get<HTMLElement>(`.control-item[data-key="${s.id}"], .control-item`).element
      expect(parseFloat(tile.style.width)).toBeCloseTo(2 * 374 / 6 - 16, 3)
      expect(w!.get<HTMLElement>('.control-grid').element.style.getPropertyValue('--grid-cols')).toBe('6')
    } finally {
      vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    }
  })
})

describe('editing the panel from the panel', () => {
  beforeEach(() => {
    useNodesStore().register({
      ...def('noise', 'Noise'),
      controls: [
        { id: 'frequency', type: 'number', label: 'Frequency', default: 1 },
        { id: 'seed', type: 'number', label: 'Seed', default: 0 },
        { id: 'code', type: 'code', label: 'Code', default: '' },
      ],
    } as unknown as NodeDefinition)
  })
  const labels = () => w!.findAll('.control-label').map((l) => (l.find('input').exists() ? (l.get('input').element as HTMLInputElement).value : l.text()))
  const addMenu = async () => {
    await w!.get('.add-btn').trigger('click')
    return w!.get('.add-popover')
  }
  const item = (text: string) => w!.findAll('.add-item').find((b) => b.text() === text)!

  it('× hides a tile, Add shows it again in its place, and a hidden tile is not placed again as new', async () => {
    const s = flows.addNode('slider', { x: 0, y: 0 }, { value: 0.5 })!
    flows.addNode('trigger', { x: 0, y: 0 })
    await open()
    const before = { ...layoutOf(s.id) }
    await button('Edit Layout').trigger('click')
    await w!.get(`.tile-slider .tile-hide`).trigger('click')
    expect(w!.find('.tile-slider').exists()).toBe(false)
    expect(layoutOf(s.id).hidden).toBe(true)
    // saved with the flow, so it travels with it
    expect(flows.activeFlow!.controlPanel?.layout.find((l) => l.nodeId === s.id)).toMatchObject({ hidden: true })
    const menu = await addMenu()
    expect(menu.text()).toContain('Hidden tiles')
    await item('Slider').trigger('click')
    expect(w!.find('.tile-slider').exists()).toBe(true)
    expect(layoutOf(s.id)).toEqual(expect.objectContaining({ x: before.x, y: before.y, w: before.w, h: before.h }))
    expect(layoutOf(s.id).hidden).toBeUndefined()
    expect(useControlPanelStore().tilesIn(flows.activeFlow!.id).filter((l) => l.nodeId === s.id)).toHaveLength(1)
  })

  it('a tile shown where another now sits goes to the first free cell', async () => {
    const s = flows.addNode('slider', { x: 0, y: 0 }, { value: 0.5 })!
    const t = flows.addNode('trigger', { x: 0, y: 0 })!
    await open()
    const panel = useControlPanelStore()
    const flowId = flows.activeFlow!.id
    panel.setTileHidden(s.id, true, { flowId })
    panel.updateControlLayout(t.id, { x: layoutOf(s.id).x, y: layoutOf(s.id).y }, true, flowId)
    panel.setTileHidden(s.id, false, { flowId, gridCols: 20, visible: new Set([t.id]) })
    const a = layoutOf(s.id), b = layoutOf(t.id)
    const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
    expect(overlap).toBe(false)
  })

  it("Add puts a node's control on the panel (never a code editor), × takes it off, and it can be renamed", async () => {
    const n = flows.addNode('noise', { x: 0, y: 0 })!
    await open()
    await button('Edit Layout').trigger('click')
    const menu = await addMenu()
    expect(menu.findAll('.add-item').map((b) => b.text())).toEqual(['Frequency', 'Seed'])
    await item('Seed').trigger('click')
    expect(useControlPanelStore().isControlExposed(n.id, 'seed', flows.activeFlow!.id)).toBe(true)
    expect(menu.findAll('.add-item').map((b) => b.text())).toEqual(['Frequency']) // stays open, Seed gone
    const input = w!.get('.tile-exposed-control .label-input')
    await input.setValue('Pattern')
    await input.trigger('change')
    expect(useControlPanelStore().exposedIn(flows.activeFlow!.id)[0].label).toBe('Pattern')
    expect(labels()).toContain('Pattern')
    await w!.get('.tile-exposed-control .tile-hide').trigger('click')
    expect(useControlPanelStore().isControlExposed(n.id, 'seed', flows.activeFlow!.id)).toBe(false)
    expect(w!.find('.tile-exposed-control').exists()).toBe(false)
  })

  it('Escape closes the menu and gives the button focus back; the filter narrows it', async () => {
    flows.addNode('noise', { x: 0, y: 0 })
    await open()
    await button('Edit Layout').trigger('click')
    await addMenu()
    await w!.get('.add-search').setValue('freq')
    expect(w!.findAll('.add-item').map((b) => b.text())).toEqual(['Frequency'])
    await w!.get('.add-popover').trigger('keydown', { key: 'Escape' })
    expect(w!.find('.add-popover').exists()).toBe(false)
    expect(document.activeElement).toBe(w!.get('.add-btn').element)
    // An item added leaves the list and takes the focus with it: Escape still closes the menu.
    await addMenu()
    await item('Seed').trigger('click')
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(w!.find('.add-popover').exists()).toBe(false)
  })

  it('a hidden tile is left out of scenes', async () => {
    const s = flows.addNode('slider', { x: 0, y: 0 }, { value: 0.5 })!
    const k = flows.addNode('trigger', { x: 0, y: 0 })!
    await open()
    const { usePresetsStore } = await import('@/stores/presets')
    const ids = () => usePresetsStore().sceneControls().map((c) => c.nodeId)
    expect(ids()).toContain(s.id)
    useControlPanelStore().setTileHidden(s.id, true, { flowId: flows.activeFlow!.id })
    expect(ids()).not.toContain(s.id)
    expect(k).toBeTruthy()
  })
})

describe('kiosk mode (a flow with no Main Output fills the screen with its panel)', () => {
  it('controls work, but not layout editing, Play/Stop or the way to the editor', async () => {
    flows.addNode('slider', { x: 0, y: 0 }, { value: 0.5 })
    useUIStore().kiosk = true
    await open()
    expect(w!.findAll('.control-item')).toHaveLength(1)
    const labels = w!.findAll('button').map((b) => b.text().trim())
    expect(labels).not.toContain('Edit Layout')
    expect(labels).not.toContain('Back to Editor')
    expect(w!.find('.control-panel-footer').exists()).toBe(false)
  })
})

describe('the Synth tile', () => {
  it('offers every sound the node has, and its knobs set the controls the node reads', async () => {
    const { SYNTH_SOUNDS } = await import('@/registry/audio/synth/sounds')
    const s = flows.addNode('synth', { x: 0, y: 0 }, { instrument: 'moog' })!
    await open()
    const options = w!.findAll('.synth-instrument option').map((o) => o.attributes('value'))
    expect(options).toEqual(SYNTH_SOUNDS.map((x) => x.value))
    // Moog Bass shows ADSR, then the filter: Cutoff and Resonance write cutoff/resonance (the old
    // tile wrote filterCutoff/filterResonance, which the node never read).
    const knobs = w!.findAll('.synth-knobs [role="slider"]')
    expect(knobs.map((k) => k.attributes('aria-label'))).toEqual(['VOL', 'ATK', 'DEC', 'SUS', 'REL', 'CUT', 'RES', 'ENV'])
    await knobs[5].trigger('keydown', { key: 'End' })
    await knobs[6].trigger('keydown', { key: 'Home' })
    expect(data(s.id)).toMatchObject({ cutoff: 20000, resonance: 0.1 })
    expect(data(s.id)).not.toHaveProperty('filterCutoff')
    expect(data(s.id)).not.toHaveProperty('filterResonance')
  })

  it('shows the knobs of the sound chosen, with the node\'s ranges', async () => {
    const s = flows.addNode('synth', { x: 0, y: 0 }, { instrument: 'sine' })!
    await open()
    await w!.get('.synth-instrument select').setValue('guitar')
    expect(data(s.id).instrument).toBe('guitar')
    const labels = w!.findAll('.synth-knobs [role="slider"]').map((k) => k.attributes('aria-label'))
    expect(labels[0]).toBe('VOL')
    expect(labels.length).toBeGreaterThan(1) // a modelled instrument's dials
    // Volume goes to the node's +6 dB, not the old tile's 0.
    await w!.findAll('.synth-knobs [role="slider"]')[0].trigger('keydown', { key: 'End' })
    expect(data(s.id).volume).toBe(6)
  })
})

describe('mapping the panel\'s own tiles to MIDI or a key', () => {
  it('a right-click on the fader, knob, trigger, an XY readout or a Synth knob opens the mapping menu', async () => {
    const ids = {
      slider: flows.addNode('slider', { x: 0, y: 0 })!.id,
      knob: flows.addNode('knob', { x: 0, y: 0 })!.id,
      trigger: flows.addNode('trigger', { x: 0, y: 0 })!.id,
      xy: flows.addNode('xy-pad', { x: 0, y: 0 })!.id,
      synth: flows.addNode('synth', { x: 0, y: 0 }, { instrument: 'moog' })!.id,
    }
    const menu = mount(ControlBindMenu, { attachTo: document.body })
    await open()
    const targets: Array<[string, Element]> = [
      ['slider value', w!.get(`[data-bind-node="${ids.slider}"][data-bind-control="value"] .fader-track`).element],
      ['knob value', w!.get(`[data-bind-node="${ids.knob}"][data-bind-control="value"]`).element],
      ['trigger value', w!.get('.trigger-btn').element],
      ['XY X', w!.get(`[data-bind-node="${ids.xy}"][data-bind-control="normalizedX"]`).element],
      ['Synth cutoff', w!.get(`[data-bind-node="${ids.synth}"][data-bind-control="cutoff"]`).element],
    ]
    for (const [what, el] of targets) {
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }))
      await flushPromises()
      expect(mapMenu(), what).not.toBeNull()
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await flushPromises()
      expect(mapMenu(), `${what}: closed`).toBeNull()
    }
    menu.unmount()
  })

  it('a right-click doesn\'t press the trigger or move the fader or XY pad', async () => {
    const s = flows.addNode('slider', { x: 0, y: 0 }, { value: 0.5 })!
    const t = flows.addNode('trigger', { x: 0, y: 0 }, { value: false })!
    const p = flows.addNode('xy-pad', { x: 0, y: 0 }, { normalizedX: 0.5, normalizedY: 0.5 })!
    await open()
    w!.get('.fader-track').element.dispatchEvent(pointer('pointerdown', { button: 2, clientY: 100 }))
    window.dispatchEvent(pointer('pointermove', { button: 2, clientY: 25 }))
    w!.get('.trigger-btn').element.dispatchEvent(pointer('pointerdown', { button: 2 }))
    const pad = w!.get('.control-widget .xy-pad').element
    vi.spyOn(pad, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON() {} } as DOMRect)
    pad.dispatchEvent(pointer('pointerdown', { button: 2, clientX: 10, clientY: 10 }))
    expect([data(s.id).value, data(t.id).value, data(p.id).normalizedX]).toEqual([0.5, false, 0.5])
  })
})

describe('the badge of a mapped tile', () => {
  const cc = { kind: 'midi' as const, device: 'Launch Control', channel: 0, type: 'cc' as const, number: 21 }
  /** It comes with its own chunk. */
  const badge = () => vi.waitFor(() => { const b = w!.find('.mapped'); expect(b.exists()).toBe(true); return b })

  it('says what plays the tile, and opens the mapping menu to change it', async () => {
    const s = flows.addNode('slider', { x: 0, y: 0 }, { value: 0.5 })!
    flows.addNode('slider', { x: 0, y: 0 }, { value: 0.5 })
    const bindings = useBindingsStore()
    bindings.add({ nodeId: s.id, controlId: 'value' }, cc)
    bindings.add({ nodeId: s.id, controlId: 'value' }, { kind: 'key', code: 'KeyF', label: 'F' })
    bindings.add({ nodeId: s.id, controlId: 'gone' }, { kind: 'key', code: 'KeyG', label: 'G' })
    await open()
    const b = await badge()
    expect(w!.findAll('.mapped')).toHaveLength(1) // not on the other slider, nor for a control that's gone
    expect(b.text()).toBe('CC 21 +1')
    expect(b.attributes('title')).toBe('Value: CC 21 · ch 1 · Launch Control\nValue: Key F')
    const menu = mount(ControlBindMenu, { attachTo: document.body })
    await b.trigger('click')
    expect(mapMenu()!.textContent).toContain('Remove CC 21')
    menu.unmount()
  })

  it('an exposed control has its own, and a player none', async () => {
    useNodesStore().register({ ...def('noise', 'Noise'), controls: [{ id: 'frequency', type: 'number', label: 'Frequency' }, { id: 'seed', type: 'number', label: 'Seed' }] } as unknown as NodeDefinition)
    const n = flows.addNode('noise', { x: 0, y: 0 })!
    for (const c of ['frequency', 'seed']) useControlPanelStore().exposeControl(n.id, c, c)
    useBindingsStore().add({ nodeId: n.id, controlId: 'seed' }, cc)
    await open()
    await badge()
    expect(w!.findAll('.control-item').map((t) => [t.attributes('aria-label'), t.find('.mapped').exists()])).toEqual([['Noise · frequency', false], ['Noise · seed', true]])
    w!.unmount()
    await open({ player: true })
    await flushPromises()
    expect(w!.find('.mapped').exists()).toBe(false)
  })
})

describe('map mode', () => {
  const targets = () => w!.findAll('.map-target')
  const names = () => targets().map((t) => t.attributes('aria-label'))
  const key = (code: string, k: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code, key: k, bubbles: true, cancelable: true }))
  let stop: () => void
  beforeEach(() => {
    __setMidiAccessForTest(async () => { throw new Error('No MIDI in this browser') })
    // happy-dom lays nothing out.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 10, top: 10, width: 20, height: 100, right: 30, bottom: 110, x: 10, y: 10, toJSON() {} } as DOMRect)
    stop = useBindingsStore().start()
  })
  afterEach(() => { stop(); __setMidiAccessForTest(null); vi.restoreAllMocks() })

  it('maps one control after another, by key where there is no MIDI', async () => {
    const s = flows.addNode('slider', { x: 0, y: 0 }, { value: 0.5 })!
    const l = flows.addNode('lfo', { x: 0, y: 0 })!
    flows.addNode('monitor', { x: 0, y: 0 })
    await open()
    await button('Map').trigger('click')
    await vi.waitFor(() => expect(targets()).toHaveLength(3))
    expect(names()).toEqual(['Map Slider, Value', 'Map LFO, Frequency (Hz)', 'Map LFO, Amplitude'])
    expect(targets()[0].attributes('style')).toContain('width: 28px') // no smaller than a finger

    await targets()[0].trigger('click')
    expect(targets()[0].attributes('aria-pressed')).toBe('true')
    await flushPromises() // MIDI was refused: still waiting, for a key
    key('KeyF', 'f')
    await flushPromises()
    expect(names()[0]).toBe('Map Slider, Value. Now Key F')
    await targets()[2].trigger('click')
    key('KeyG', 'g')
    await flushPromises()
    expect(flows.activeFlow!.bindings!.map((b) => [b.nodeId, b.controlId, b.source.kind === 'key' && b.source.code])).toEqual([[s.id, 'value', 'KeyF'], [l.id, 'amplitude', 'KeyG']])
    expect(data(s.id).value).toBe(0.5) // pressed to be mapped, not to be played
  })

  it('Escape gives up the one waiting, then ends it; so does Edit Layout', async () => {
    flows.addNode('slider', { x: 0, y: 0 })
    await open()
    await button('Map').trigger('click')
    await vi.waitFor(() => expect(targets()).toHaveLength(1))
    await targets()[0].trigger('click')
    key('Escape', 'Escape')
    await flushPromises()
    expect(useBindingsStore().learning).toBeNull()
    expect(targets()).toHaveLength(1)
    key('Escape', 'Escape')
    await flushPromises()
    expect(targets()).toHaveLength(0)

    await button('Map').trigger('click')
    await vi.waitFor(() => expect(targets()).toHaveLength(1))
    await targets()[0].trigger('click')
    await button('Edit Layout').trigger('click')
    expect(targets()).toHaveLength(0)
    expect(useBindingsStore().learning).toBeNull()
  })
})

describe('ControlPanelView: Knob', () => {
  it("turns 0–1, as the node's value is, and shows what the node gives across its Min and Max", async () => {
    const n = flows.addNode('knob', { x: 0, y: 0 }, { value: 0.5, min: 100, max: 800 })!
    await open()
    const knob = w!.get(`[data-bind-node="${n.id}"][data-bind-control="value"]`)
    expect(knob.get('.knob-value').text()).toBe('450.00')
    const dial = knob.get('canvas').element
    dial.dispatchEvent(pointer('pointerdown', { clientY: 200 }))
    dial.dispatchEvent(pointer('pointermove', { clientY: 0 })) // past the top of its range
    dial.dispatchEvent(pointer('pointerup', { clientY: 0 }))
    await flushPromises()
    expect(data(n.id).value).toBe(1) // it was 800, and the node gave 560,100
    expect(knob.get('.knob-value').text()).toBe('800.00')
  })
})
