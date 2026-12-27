/**
 * The sidebar: its tabs, and the Nodes tab (the palette), which is searched, filtered, opened section by
 * section, and dragged from. Through the DOM, so it holds whichever file owns the code.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'

const ai = vi.hoisted(() => ({ ready: false, heard: new Set<() => void>() }))
vi.mock('@/services/ai/AIInference', () => ({
  aiInference: {
    listModelInfo: () => [['m', { state: ai.ready ? 'ready' : 'idle' }]],
    subscribe: (f: () => void) => { ai.heard.add(f); return () => ai.heard.delete(f) },
  },
}))
const stub = vi.hoisted(() => (name: string) => ({ default: { name, template: `<div class="stub">${name}</div>` } }))
vi.mock('@/components/assets/AssetBrowser.vue', () => stub('Assets here'))
vi.mock('@/components/flows/FlowLibrary.vue', () => stub('Flows here'))
vi.mock('@/components/connections/ConnectionSidebar.vue', () => stub('Links here'))
vi.mock('@/components/controls/MappingsPanel.vue', () => stub('Mappings here'))

import AppSidebar from '@/components/layout/AppSidebar.vue'

let w: VueWrapper
let ui: ReturnType<typeof useUIStore>
let nodes: ReturnType<typeof useNodesStore>
let flows: ReturnType<typeof useFlowsStore>

const def = (id: string, name: string, category: string, extra: Partial<NodeDefinition> = {}) => nodes.register({
  id, name, version: '1', category, description: `About ${name}`, icon: 'x', platforms: ['web'], inputs: [], outputs: [], controls: [], ...extra,
} as NodeDefinition)

beforeEach(async () => {
  localStorage.clear()
  setActivePinia(createPinia())
  ui = useUIStore()
  nodes = useNodesStore()
  flows = useFlowsStore()
  flows.createFlow('Main')
  ai.ready = false
  def('slider', 'Slider', 'inputs')
  def('trigger', 'Trigger', 'inputs') // one of the section's essentials
  def('glow', 'Glow', 'visual', { alsoIn: ['ai'] })
  def('agent', 'Agent', 'ai')
  def('subflow', 'Subflow', 'subflows')
  w = mount(AppSidebar, { attachTo: document.body })
  await flushPromises()
})
afterEach(() => { w.unmount(); document.body.innerHTML = ''; document.body.className = '' })

const section = (name: string) => w.findAll('.category-section').find((s) => s.get('.category-name').text() === name)!
const open = (name: string) => section(name).get('.category-header').trigger('click')
const items = (name: string) => section(name).findAll('.node-item').map((i) => i.get('.node-item-name').text())
const item = (name: string) => w.findAll('.node-item').find((i) => i.get('.node-item-name').text() === name)!
const search = (q: string) => w.get('.search-input').setValue(q)

describe('the tabs', () => {
  it('show one panel each, and the open one its name', async () => {
    const tabs = () => w.findAll('[role=tab]')
    expect(tabs().map((t) => t.attributes('aria-label'))).toEqual(['Nodes', 'Flows', 'Assets', 'Links', 'Mappings'])
    for (const [i, says] of [[1, 'Flows here'], [2, 'Assets here'], [3, 'Links here'], [4, 'Mappings here']] as const) {
      await tabs()[i].trigger('click')
      expect(w.get('.stub').text()).toBe(says)
      expect(w.find('.search-input').exists()).toBe(false)
      expect(tabs().filter((t) => t.attributes('aria-selected') === 'true')).toHaveLength(1)
      expect(tabs()[i].text()).toBe(tabs()[i].attributes('aria-label'))
      expect(tabs()[0].text()).toBe('')
    }
    ui.openSidebarTab('nodes') // from elsewhere in the app
    await flushPromises()
    expect(w.find('.search-input').exists()).toBe(true)
  })

  it('fold away with the sidebar, and it floats on a phone', async () => {
    await w.get('[title="Collapse sidebar"]').trigger('click')
    expect(w.find('.sidebar-content').exists()).toBe(false)
    expect(w.get<HTMLElement>('.app-sidebar').element.style.width).toBe('0px')
    ui.isMobile = true
    await w.get('[title="Expand sidebar"]').trigger('click')
    expect(w.get('.app-sidebar').classes()).toContain('panel-overlay')
    ui.isMobile = false
    await flushPromises()
    expect(w.get<HTMLElement>('.app-sidebar').element.style.width).toBe('240px')
  })
})

describe('the sections', () => {
  it('start closed, with their count, and stay as they were left', async () => {
    expect(w.findAll('.node-item')).toHaveLength(0)
    expect(section('Inputs').get('.category-count').text()).toBe('2')
    await open('Inputs')
    expect(items('Inputs')).toEqual(['Trigger', 'Slider']) // essentials first
    expect(item('Trigger').attributes('aria-label')).toBe('Add Trigger node (essential)')
    expect(item('Slider').attributes('aria-label')).toBe('Add Slider node')
    await w.findAll('[role=tab]')[1].trigger('click')
    await w.findAll('[role=tab]')[0].trigger('click')
    expect(items('Inputs')).toHaveLength(2)
    await open('Inputs')
    expect(w.findAll('.node-item')).toHaveLength(0)
  })

  it('list a node in each it belongs to', async () => {
    await open('AI (Local)')
    await open('Visual')
    expect(items('AI (Local)')).toEqual(expect.arrayContaining(['Agent', 'Glow']))
    expect(items('Visual')).toEqual(['Glow'])
  })

  it('AI offers its models until one is ready', async () => {
    await w.get('.ai-load-btn').trigger('click')
    expect(ui.aiModelManagerOpen).toBe(true)
    ai.ready = true
    for (const f of ai.heard) f()
    await flushPromises()
    expect(w.find('.ai-load-btn').exists()).toBe(false)
  })
})

describe('searching', () => {
  it('opens what matches, best first, each node once, and folds it again after', async () => {
    await search('glow')
    expect(w.findAll('.category-section').map((s) => s.get('.category-name').text())).toEqual(['Visual'])
    expect(items('Visual')).toEqual(['Glow'])
    await search('agent')
    expect(w.findAll('.category-name')[0].text()).toBe('AI (Local)')
    await search('')
    expect(w.findAll('.node-item')).toHaveLength(0)
    await search('zzzzzz')
    expect(w.get('.no-results').text()).toBe('No nodes found')
  })
})

describe('the category filter', () => {
  const button = () => w.get('.select-display')
  const option = (text: string) => w.findAll('[role=option]').find((o) => o.text().startsWith(text))!

  it('shows one category, and a search looks past it', async () => {
    expect(button().text()).toBe('All Categories (5)')
    await button().trigger('click')
    expect(button().attributes('aria-expanded')).toBe('true')
    expect(option('All Categories').attributes('aria-selected')).toBe('true')
    await option('Inputs').trigger('click')
    expect(w.find('[role=listbox]').exists()).toBe(false)
    expect(button().text()).toBe('Inputs (2)')
    expect(w.findAll('.category-name').map((n) => n.text())).toEqual(['Inputs'])
    await search('agent')
    expect(button().text()).toBe('Searching all categories')
    expect(items('AI (Local)')).toContain('Agent')
    // One chosen during the search narrows it.
    await button().trigger('click')
    await option('Inputs').trigger('click')
    expect(button().text()).toBe('Searching Inputs')
    expect(w.findAll('.category-name').map((n) => n.text())).not.toContain('AI (Local)')
    await search('')
    expect(button().text()).toBe('Inputs (2)')
    await button().trigger('click')
    await option('All').trigger('click')
    expect(nodes.categoryFilter).toBeNull()
  })

  it('closes with Escape, or a click elsewhere', async () => {
    await button().trigger('click')
    await w.get('.custom-select').trigger('keydown', { key: 'Escape' })
    expect(w.find('[role=listbox]').exists()).toBe(false)
    await button().trigger('click')
    document.body.click()
    await flushPromises()
    expect(w.find('[role=listbox]').exists()).toBe(false)
  })
})

describe('adding a node', () => {
  const at = (type: string, x: number, y: number, init: PointerEventInit = {}) => new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, ...init })
  const ghost = () => document.querySelector('.node-drag-ghost')
  let under: Element | null
  beforeEach(async () => {
    document.body.insertAdjacentHTML('beforeend', '<div class="flow-canvas"><i id="on"></i><div class="vue-flow__panel"><i id="panel"></i></div></div>')
    under = null
    document.elementFromPoint = () => under
    await open('Inputs')
  })
  async function press(init: PointerEventInit = {}) {
    item('Slider').element.dispatchEvent(at('pointerdown', 10, 10, init))
    await flushPromises()
  }
  async function move(x: number, y: number, over: string | null) {
    under = over ? document.getElementById(over) : null
    window.dispatchEvent(at('pointermove', x, y))
    await flushPromises()
  }

  it('a tap asks for it in the middle', async () => {
    await press()
    window.dispatchEvent(at('pointerup', 12, 11))
    await item('Slider').trigger('click')
    expect(ui.pendingNodeAdds).toEqual(['slider'])
    expect(ui.pendingNodeDrops).toEqual([])
  })

  it('a drag shows its name under the pointer, and drops it on the canvas once', async () => {
    await press()
    await move(13, 12, null)
    expect(ghost()).toBeNull() // not a drag yet
    await move(300, 200, null)
    expect(ghost()!.textContent!.trim()).toBe('Slider')
    expect(ghost()!.classList.contains('is-over-canvas')).toBe(false)
    expect(document.body.classList.contains('latch-node-dragging')).toBe(true)
    await move(400, 220, 'on')
    expect(ghost()!.classList.contains('is-over-canvas')).toBe(true)
    window.dispatchEvent(at('pointerup', 400, 220))
    await item('Slider').trigger('click') // the browser's click after the release
    expect(ui.pendingNodeDrops).toEqual([{ nodeType: 'slider', clientX: 400, clientY: 220 }])
    expect(ui.pendingNodeAdds).toEqual([])
    expect(ghost()).toBeNull()
    expect(document.body.classList.contains('latch-node-dragging')).toBe(false)
  })

  it("isn't dropped off the canvas, on its buttons, or after Escape", async () => {
    for (const [over, key] of [[null, ''], ['panel', ''], ['on', 'Escape']] as const) {
      await press()
      await move(400, 220, over)
      if (key) window.dispatchEvent(new KeyboardEvent('keydown', { key }))
      window.dispatchEvent(at('pointerup', 400, 220))
      await flushPromises()
      expect(ghost()).toBeNull()
    }
    expect(ui.pendingNodeDrops).toEqual([])
  })

  it('a finger scrolls the list, and the sidebar lets go of a drag when it closes', async () => {
    await press({ pointerType: 'touch' })
    await move(400, 220, 'on')
    expect(ghost()).toBeNull()
    await press()
    await move(400, 220, 'on')
    w.unmount()
    expect(ghost()).toBeNull()
    expect(document.body.classList.contains('latch-node-dragging')).toBe(false)
    window.dispatchEvent(at('pointerup', 400, 220))
    expect(ui.pendingNodeDrops).toEqual([])
    w = mount(AppSidebar, { attachTo: document.body })
  })
})

describe('your subflows', () => {
  it('are listed to add, but not the open one nor one that holds it', async () => {
    const main = flows.activeFlowId!
    const inner = flows.createSubflow('Echo')
    const outer = flows.createSubflow('Hall')
    flows.setActiveFlow(outer.id)
    flows.addNode('subflow', { x: 0, y: 0 }, { subflowId: inner.id })
    flows.setActiveFlow(main)
    await flushPromises()
    await open('Subflows')
    expect(items('Subflows')).toEqual(['Subflow', 'Echo', 'Hall'])
    expect(item('Hall').get('.node-item-desc').text()).toBe('0 in, 0 out · 1 node inside')
    await item('Echo').trigger('click')
    expect(ui.pendingNodeAdds).toEqual([{ nodeType: 'subflow', data: { subflowId: inner.id, label: 'Echo' } }])
    flows.setActiveFlow(inner.id)
    await flushPromises()
    expect(items('Subflows')).toEqual(['Subflow'])
    flows.setActiveFlow(main)
    await search('hall')
    expect(items('Subflows')).toEqual(['Hall'])
  })
})
