/** The header: what it plays, where it leads, and what moves into its More menu. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useConnectionsStore } from '@/stores/connections'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { useRuntimeStore } from '@/stores/runtime'
import { useUIStore } from '@/stores/ui'
import { allNodes } from '@/registry'
import { useFlowHistory } from '@/composables/useFlowHistory'
import AppHeader from '@/components/layout/AppHeader.vue'

const route = reactive({ name: 'editor' })
const push = vi.hoisted(() => vi.fn())
vi.mock('vue-router', () => ({ useRoute: () => route, useRouter: () => ({ push }) }))

const save = vi.hoisted(() => ({ ok: true, failures: { value: 0 }, error: { value: null as string | null } }))
vi.mock('@/composables/usePersistence', () => ({
  usePersistence: () => ({ saveChangedFlows: async () => save.ok }),
  useSaveStatus: () => ({ saveError: save.error, saveFailures: save.failures }),
}))

const controls = { start: vi.fn(), stop: vi.fn(), toggle: vi.fn() }
let w: VueWrapper
let flows: ReturnType<typeof useFlowsStore>
let ui: ReturnType<typeof useUIStore>

const button = (name: string) => [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent!.trim()) === name)
async function press(name: string): Promise<void> {
  button(name)!.click()
  await flushPromises()
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  route.name = 'editor'
  save.ok = true
  save.failures.value = 0
  const nodes = useNodesStore()
  for (const d of allNodes) nodes.register(d)
  flows = useFlowsStore()
  ui = useUIStore()
  flows.createFlow('Mine')
  w = mount(AppHeader, { attachTo: document.body, global: { provide: { executionControls: controls } } })
})
afterEach(() => { w.unmount(); document.body.innerHTML = '' })

describe('playing', () => {
  it('plays a flow that has nodes, and stops one that plays', async () => {
    expect(button('Play (add nodes to run)')!.disabled).toBe(true)
    flows.addNode('constant', { x: 0, y: 0 })
    await flushPromises()
    await press('Play')
    expect(controls.toggle).toHaveBeenCalledOnce()
    expect(button('Stop')!.disabled).toBe(true)
    useRuntimeStore().start()
    await flushPromises()
    expect(button('Pause')).toBeDefined()
    await press('Stop')
    expect(controls.stop).toHaveBeenCalledOnce()
  })

  it('undoes and redoes, and says what', async () => {
    expect(button('Undo')!.disabled).toBe(true)
    useFlowHistory().withHistory('Add LFO node', () => flows.addNode('lfo', { x: 0, y: 0 }))
    await flushPromises()
    expect(button('Undo')!.title).toMatch(/^Undo: Add LFO node \(/)
    await press('Undo')
    expect(flows.activeNodes).toHaveLength(0)
    await press('Redo')
    expect(flows.activeNodes).toHaveLength(1)
  })
})

describe('the views', () => {
  it('go to one another, and say which is open', async () => {
    expect(button('Editor')!.getAttribute('aria-current')).toBe('page')
    await press('Control Panel')
    expect(push).toHaveBeenCalledWith({ name: 'controls' })
  })

  it("the panels' buttons are there only with the panels", async () => {
    expect(button('Collapse sidebar')).toBeDefined()
    expect(button('Hide properties') ?? button('Show properties')).toBeDefined()
    route.name = 'controls'
    await flushPromises()
    expect(button('Collapse sidebar')).toBeUndefined()
    expect(button('Hide properties') ?? button('Show properties')).toBeUndefined()
  })
})

describe('your flows', () => {
  it('shows the library, then closes it', async () => {
    await press('Your flows')
    expect([ui.sidebarOpen, ui.sidebarTab]).toEqual([true, 'flows'])
    expect(button('Your flows')!.getAttribute('aria-pressed')).toBe('true')
    await press('Your flows')
    expect(ui.sidebarOpen).toBe(false)
  })

  it('from the Control Panel leads to it, though the sidebar was left on it', async () => {
    ui.openSidebarTab('flows')
    route.name = 'controls'
    await flushPromises()
    expect(button('Your flows')!.getAttribute('aria-pressed')).toBe('false')
    const asks = ui.editorAsks
    await press('Your flows')
    expect([ui.sidebarOpen, ui.editorAsks]).toEqual([true, asks + 1])
  })

  it('saves them all, and says so only when it did', async () => {
    const notify = vi.spyOn(ui, 'notify')
    await press('Save all flows')
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('All flows saved in this browser'), 'success')
    notify.mockClear()
    save.ok = false
    await press('Save all flows')
    expect(notify).not.toHaveBeenCalled() // the save itself says why
    save.failures.value = 1
    save.error.value = 'disk full'
    await press('Save all flows')
    expect(notify).toHaveBeenCalledWith("Still couldn't save your changes: disk full", 'error')
  })
})

describe('the rest', () => {
  it('opens what each button names', async () => {
    await press('Connection Manager')
    expect(useConnectionsStore().modalOpen).toBe(true)
    await press('Bluetooth devices')
    expect(ui.bluetoothDeviceManagerOpen).toBe(true)
    await press('Node Explorer')
    expect([ui.nodeExplorerOpen, ui.nodeExplorerTab]).toEqual([true, 'nodes'])
    await press('Example flows')
    expect(ui.nodeExplorerTab).toBe('snippets')
    await press('Help and shortcuts')
    expect(ui.helpOpen).toBe(true)
    await press('Load Local AI')
    expect(ui.aiModelManagerOpen).toBe(true)
  })

  it('has it all in the More menu too, with what a phone has no room for', async () => {
    await press('More actions')
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    expect(items.map((i) => i.textContent!.trim())).toEqual([
      'AI models', 'Your flows', 'Connection Manager', 'Bluetooth devices', 'Save all flows', 'Node Explorer', 'Help and shortcuts', 'LATCH on GitHub',
    ])
    items[0].click()
    await flushPromises()
    expect(ui.aiModelManagerOpen).toBe(true)
    expect(document.querySelector('[role="menuitem"]')).toBeNull()
  })
})
