/** The tabs of the open flows and the library's list, and the one menu both have. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

const db = vi.hoisted(() => ({ saveFlow: vi.fn(), saveChangedFlows: vi.fn(), deleteFlow: vi.fn() }))
const share = vi.hoisted(() => ({ exportFlowFile: vi.fn(), copyFlow: vi.fn(), exportAllFlows: vi.fn() }))
vi.mock('@/composables/usePersistence', () => ({ usePersistence: () => db }))
vi.mock('@/services/security/exportSecrets', () => share)

import FlowLibrary from '@/components/flows/FlowLibrary.vue'
import FlowTabs from '@/components/layout/FlowTabs.vue'
import { useFlowsStore } from '@/stores/flows'

let w: VueWrapper
let flows: ReturnType<typeof useFlowsStore>
let ids: string[]
const names = () => flows.mainFlows.map((f) => f.name)
const tab = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent!.includes(name))!
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((i) => i.textContent!.trim())
const press = async (text: string) => {
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [aria-modal="true"] button')].filter((b) => b.textContent!.trim() === text).at(-1)!.click()
  await flushPromises()
}
const key = async (k: string, more: KeyboardEventInit = {}) => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...more })); await flushPromises() }
const rightClick = async (el: Element) => { el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })); await flushPromises() }

beforeEach(() => {
  setActivePinia(createPinia())
  for (const f of [...Object.values(db), ...Object.values(share)]) f.mockReset().mockResolvedValue(undefined)
  flows = useFlowsStore()
  ids = ['A', 'B', 'C'].map((n) => flows.createFlow(n).id)
})
afterEach(() => { w.unmount(); document.body.innerHTML = '' })

describe('the tabs', () => {
  beforeEach(() => { w = mount(FlowTabs, { attachTo: document.body }) })

  it('renaming one that isn\'t shown saves it', async () => {
    await rightClick(tab('A'))
    await press('Rename')
    const field = document.querySelector<HTMLInputElement>('[role="dialog"] input')!
    expect(field.value).toBe('A')
    field.value = ' Drums '
    field.dispatchEvent(new Event('input'))
    await key('Enter')
    expect(names()).toEqual(['Drums', 'B', 'C'])
    expect(db.saveFlow).toHaveBeenCalledWith(ids[0])
    expect(document.activeElement).toBe(tab('Drums'))
  })

  it('Share has the ways to share the open flow, and says why it can\'t be an app here', async () => {
    const share = [...document.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent!.trim() === 'Share')!
    share.click()
    await flushPromises()
    expect(items()).toEqual(['Export flow file…', 'Copy flow JSON', 'Copy player link', 'Export player file…', 'Export App…'])
    await press('Export App…')
    expect(document.querySelector('[role="note"]')!.textContent).toContain('Main Output')
    await press('Close')

    flows.addNode('main-output', { x: 0, y: 0 })
    vi.stubGlobal('fetch', async () => { throw new Error('offline') })
    try {
      share.click()
      await flushPromises()
      await press('Export App…')
      await vi.waitFor(() => expect(document.querySelector('[role="note"]')?.textContent).toContain('couldn’t reach'))
      await press('Close')
      ;(window as unknown as { electronAPI?: unknown }).electronAPI = { player: { get: async () => ({ available: true }) } }
      share.click()
      await flushPromises()
      await press('Export App…')
      expect(document.querySelector('[role="note"]')).toBeNull()
      expect(document.body.textContent).toContain('Choose where…')
    } finally {
      vi.unstubAllGlobals()
      delete (window as unknown as { electronAPI?: unknown }).electronAPI
    }
  })

  it('its menu fits the flow: no switching to the one shown', async () => {
    await rightClick(tab('C'))
    expect(items()).toEqual(['Rename', 'Duplicate', 'Export flow file…', 'Copy flow JSON', 'Copy player link', 'Export player file…', 'Export App…', 'Close tab', 'Delete…'])
    await key('Escape')
    await rightClick(tab('A'))
    expect(items()[0]).toBe('Switch to tab')
    await press('Switch to tab')
    expect(flows.activeFlowId).toBe(ids[0])
  })

  it('deleting asks, can export first, and leaves the focus on a tab', async () => {
    tab('C').focus()
    await key('F10', { shiftKey: true })
    await press('Delete…')
    expect(document.querySelector('[role="alertdialog"]')!.textContent).toContain('Delete “C”?')
    await press('Export first')
    expect(share.exportFlowFile).toHaveBeenCalledWith(ids[2])
    await press('Cancel')
    expect(names()).toEqual(['A', 'B', 'C'])
    expect(document.activeElement).toBe(tab('C'))
    await rightClick(tab('C'))
    await press('Delete…')
    await press('Delete')
    expect(db.deleteFlow).toHaveBeenCalledWith(ids[2])
    expect(names()).toEqual(['A', 'B'])
    expect(document.activeElement).toBe(tab(flows.activeFlow!.name))
  })

  it('works from the keyboard, closing one handing the focus to the next', async () => {
    tab('C').focus()
    await key('Home')
    expect([flows.activeFlow!.name, document.activeElement]).toEqual(['A', tab('A')])
    await key('ArrowRight')
    expect(flows.activeFlow!.name).toBe('B')
    await key('Delete')
    expect(flows.openFlows.map((f) => f.name)).toEqual(['A', 'C'])
    expect(names()).toEqual(['A', 'B', 'C'])
    expect(document.activeElement).toBe(tab(flows.activeFlow!.name))
    await key('F2')
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
  })
})

describe('the library', () => {
  beforeEach(() => { w = mount(FlowLibrary, { attachTo: document.body }) })
  const more = (name: string) => document.querySelector<HTMLElement>(`[aria-label="More actions for ${name}"]`)!

  it('has the same menu, from its button (which closes it again) or a right-click', async () => {
    flows.closeFlow(ids[0])
    await flushPromises()
    more('A').click()
    await flushPromises()
    expect(items()).toEqual(['Open in a tab', 'Rename', 'Duplicate', 'Export flow file…', 'Copy flow JSON', 'Copy player link', 'Export player file…', 'Export App…', 'Delete…'])
    more('A').click()
    await flushPromises()
    expect(items()).toEqual([])
    await rightClick([...document.querySelectorAll('.row-main')].find((r) => r.textContent!.includes('B'))!)
    await press('Rename')
    const field = document.querySelector<HTMLInputElement>('.rename-input')!
    field.value = 'Bass'
    field.dispatchEvent(new Event('input'))
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    await flushPromises()
    expect(names()).toEqual(['A', 'Bass', 'C'])
  })

  it('opens pasted flow JSON, and nothing else', async () => {
    const [, , paste] = document.querySelectorAll<HTMLElement>('.lib-actions button')
    paste.click()
    await flushPromises()
    const box = document.querySelector('textarea')!
    const type = async (text: string) => { box.value = text; box.dispatchEvent(new Event('input')); await flushPromises() }
    const open = () => [...document.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Open flow')!
    await type('hello')
    expect(open().disabled).toBe(true)
    expect(document.querySelector('.paste-error')).not.toBeNull()
    await type(flows.exportFlow(ids[1]))
    await press('Open flow')
    expect(flows.mainFlows).toHaveLength(4)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })
})
