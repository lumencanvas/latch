/**
 * What's around the Control Panel's tiles, and a tile's own frame: the empty panel, the player's footer,
 * a layout made on a wider screen, names, kiosk mode. Through the DOM, so it holds whichever file owns
 * the code.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'
import { useRuntimeStore } from '@/stores/runtime'
import { useControlPanelStore } from '@/stores/controlPanel'

const push = vi.hoisted(() => vi.fn())
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/services/output/surface', () => ({
  drawOutputSurface: vi.fn(), peekOutputSurface: () => undefined, subscribeOutputSurface: () => () => {},
}))
vi.mock('@/services/input/pointer', () => ({ attachPointerSurface: () => () => {} }))

import ControlPanelView from '@/views/ControlPanelView.vue'
import '@/components/controls/NodeView.vue'
import '@/components/controlPanel/MappedBadge.vue'
import '@/components/controlPanel/MapLayer.vue'
import { registerPanelNodes } from '../../helpers/panelNodes'

/** The panel's width, as the browser reports it. */
let width = 1200
vi.stubGlobal('ResizeObserver', class {
  constructor(private cb: (e: { contentRect: { width: number } }[]) => void) {}
  observe() { this.cb([{ contentRect: { width } }]) }
  disconnect() {}
})

let w: VueWrapper | null = null
let flows: ReturnType<typeof useFlowsStore>
let panel: ReturnType<typeof useControlPanelStore>

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  registerPanelNodes()
  useNodesStore().register({
    id: 'noise', name: 'Noise', version: '1', category: 'math', description: '', icon: 'x', platforms: ['web'], inputs: [], outputs: [],
    controls: [
      { id: 'seed', type: 'number', label: 'Seed', default: 7 },
      { id: 'code', type: 'code', label: 'Code', default: '' },
    ],
  } as unknown as NodeDefinition)
  flows = useFlowsStore()
  flows.createFlow('Night Show')
  panel = useControlPanelStore()
  width = 1200
  push.mockReset()
})
afterEach(() => { w?.unmount(); w = null; document.body.innerHTML = '' })

const flowId = () => flows.activeFlow!.id
async function open(props: Record<string, unknown> = {}, provide: Record<string, unknown> = {}) {
  w = mount(ControlPanelView, { props, attachTo: document.body, global: { provide } })
  await flushPromises()
  return w
}
const button = (name: string) => w!.findAll('button').find((b) => b.text().trim() === name)

describe('a panel with nothing on it', () => {
  it('says what goes on it, and leads to the editor', async () => {
    await open()
    expect(w!.get('.empty-state h2').text()).toBe('No Controls in Flow')
    expect(w!.get('.empty-state').text()).toContain('Slider, Knob, Trigger')
    expect(button('Map')).toBeUndefined() // nothing to map
    await button('Go to Editor')!.trigger('click')
    expect(push).toHaveBeenCalledWith({ name: 'editor' })
    expect(useUIStore().viewMode).toBe('editor')
  })

  it('says how to show the tiles again when each is hidden', async () => {
    const s = flows.addNode('slider', { x: 0, y: 0 })!
    await open()
    expect(w!.find('.empty-state').exists()).toBe(false)
    panel.setTileHidden(s.id, true, { flowId: flowId() })
    await flushPromises()
    expect(w!.get('.empty-state').text()).toBe('Every tile is hidden Edit Layout, then Add, shows them again.')
  })

  it('tells a player no more than that', async () => {
    await open({ player: true })
    expect(w!.get('.empty-state').text()).toBe('No Controls in Flow')
    expect(w!.get('.empty-state').find('button').exists()).toBe(false)
  })
})

describe('the player', () => {
  it("has the flow's name, LIVE, and a footer that plays, stops and counts", async () => {
    flows.addNode('slider', { x: 0, y: 0 })
    const controls = { start: vi.fn(), stop: vi.fn() }
    await open({ player: true }, { executionControls: controls })
    expect(w!.get('h1').text()).toBe('Night Show')
    expect(w!.find('.running-indicator').exists()).toBe(false)
    expect(w!.get('.flow-info').text()).toBe('1 control')
    await button('PLAY')!.trigger('click')
    expect(controls.start).toHaveBeenCalledOnce()
    Object.assign(useRuntimeStore(), { status: 'running', fps: 59 })
    await flushPromises()
    expect(w!.get('.running-indicator').text()).toBe('LIVE')
    expect(w!.get('.fps-display').text()).toBe('59 FPS')
    await button('STOP')!.trigger('click')
    expect(controls.stop).toHaveBeenCalledOnce()
  })

  it('plays with nothing given to it to play with (a phone)', async () => {
    await open({ player: true })
    await button('PLAY')!.trigger('click')
    expect(useRuntimeStore().isRunning).toBe(true)
    await button('STOP')!.trigger('click')
    expect(useRuntimeStore().isRunning).toBe(false)
  })
})

describe('kiosk mode', () => {
  it('is the output alone, or the panel with no footer', async () => {
    const o = flows.addNode('main-output', { x: 0, y: 0 })!
    const ui = useUIStore()
    ui.kiosk = true
    ui.startPerform(o.id)
    await open()
    expect(w!.classes()).toEqual(expect.arrayContaining(['perform', 'kiosk']))
    expect(w!.find('.perform-hint').exists()).toBe(false)
    expect(w!.find('.perform-fullscreen').exists()).toBe(false)
    expect(w!.get<HTMLElement>('.cp-body').element.style.display).toBe('none')
    ui.endPerform()
    await flushPromises()
    expect(w!.classes()).not.toContain('kiosk')
    expect(w!.get<HTMLElement>('.cp-body').element.style.display).toBe('')
    expect(w!.find('.control-panel-footer').exists()).toBe(false)
    expect(button('Edit Layout')).toBeUndefined()
  })
})

describe('a layout made on a wider screen', () => {
  async function narrow(props: Record<string, unknown> = {}) {
    const [a, b] = [flows.addNode('slider', { x: 0, y: 0 })!, flows.addNode('knob', { x: 0, y: 0 })!]
    panel.updateControlLayout(a.id, { x: 0, y: 0, w: 2, h: 4 }, true, flowId())
    panel.updateControlLayout(b.id, { x: 14, y: 0, w: 3, h: 3 }, true, flowId())
    width = 374
    await open(props)
    return b.id
  }
  const saved = (id: string) => panel.tilesIn(flowId()).find((l) => l.nodeId === id)!

  it('is packed again for this one, and saved only by Auto Layout', async () => {
    const knob = await narrow()
    expect(w!.get('.cp-toolbar .reflow-note').text()).toBe('Re-packed for this screen')
    expect(parseFloat(w!.get<HTMLElement>('.tile-knob').element.style.left)).toBeLessThan(374)
    expect(saved(knob).x).toBe(14)
    await button('Auto Layout')!.trigger('click')
    expect(saved(knob).x).toBeLessThan(6)
    expect(w!.find('.reflow-note').exists()).toBe(false)
    expect(button('Auto Layout')).toBeUndefined() // Edit Layout has it too
    await button('Edit Layout')!.trigger('click')
    expect(button('Auto Layout')).toBeDefined()
  })

  it("is noted in the player's footer", async () => {
    await narrow({ player: true })
    expect(w!.get('.flow-info').text()).toBe('2 controls · re-packed for this screen')
  })
})

describe("a tile's frame", () => {
  it('is named for a screen reader, with its place while the layout is edited', async () => {
    flows.addNode('slider', { x: 0, y: 0 }, { label: 'Fog' })
    await open()
    const tile = w!.get('.control-item')
    expect(tile.attributes()).toMatchObject({ role: 'group', 'aria-label': 'Fog' })
    expect(tile.attributes('tabindex')).toBeUndefined()
    expect(tile.get('.label-text').attributes('title')).toBe('Fog')
    await button('Edit Layout')!.trigger('click')
    expect(tile.attributes('aria-label')).toBe('Fog tile, column 1, row 1, 2 by 4. Arrows move, Shift+arrows resize.')
    expect(tile.get('.control-widget').attributes('inert')).toBeDefined() // covered, so not to be tabbed to
    await button('Done')!.trigger('click')
    expect(tile.get('.control-widget').attributes('inert')).toBeUndefined()
  })

  it("renames its node when the name is given, and not to nothing", async () => {
    const s = flows.addNode('slider', { x: 0, y: 0 }, { label: 'Fog' })!
    await open()
    await button('Edit Layout')!.trigger('click')
    const name = w!.get<HTMLInputElement>('.label-input')
    name.element.value = '  Haze '
    await name.trigger('input')
    expect(s.data.label).toBe('Fog') // not at each key
    await name.trigger('change')
    expect(flows.activeFlow!.nodes[0].data.label).toBe('Haze')
    name.element.value = '   '
    await name.trigger('change')
    expect(flows.activeFlow!.nodes[0].data.label).toBe('Haze')
    expect(name.element.value).toBe('Haze') // the field doesn't stay blank
  })

  it("holds one control, named for its node, that sets the node's value", async () => {
    const n = flows.addNode('noise', { x: 0, y: 0 })!
    panel.exposeControl(n.id, 'seed', '', { flowId: flowId() })
    panel.exposeControl(n.id, 'code', 'Code', { flowId: flowId() })
    await open()
    expect(w!.findAll('.control-item').map((t) => t.attributes('aria-label'))).toEqual(['Noise · Seed']) // never a code editor
    // all of it is the control's, for a right-click or map mode
    expect(w!.get('.exposed-control').attributes()).toMatchObject({ 'data-bind-node': n.id, 'data-bind-control': 'seed' })
    const input = w!.get<HTMLInputElement>('.exposed-control input')
    expect(input.element.value).toBe('7')
    await input.setValue('12')
    await input.trigger('change')
    expect(flows.activeFlow!.nodes[0].data.seed).toBe(12)
  })

  it('is gone, with its place, once its node is', async () => {
    const s = flows.addNode('slider', { x: 0, y: 0 })!
    const n = flows.addNode('noise', { x: 0, y: 0 })!
    panel.exposeControl(n.id, 'seed', '', { flowId: flowId() })
    await open()
    expect(w!.findAll('.control-item')).toHaveLength(2)
    w!.unmount()
    flows.activeFlow!.nodes = []
    await open()
    expect(w!.findAll('.control-item')).toHaveLength(0)
    expect(panel.tilesIn(flowId()).map((l) => l.nodeId)).not.toContain(s.id)
    expect(panel.exposedIn(flowId())).toEqual([])
  })
})
