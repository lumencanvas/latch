import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount, flushPromises } from '@vue/test-utils'

// No IndexedDB here: the flow's own connections come from it (or the live ones, once it's loaded).
vi.mock('@/composables/usePersistence', () => ({ connectionsOf: async (id: string) => [{ id: `mqtt-of-${id}` }] }))

import { useFlowsStore } from '@/stores/flows'
import { useRuntimeStore } from '@/stores/runtime'
import { useUIStore } from '@/stores/ui'
import NativePlayButton from '@/components/layout/NativePlayButton.vue'

/** Play natively's button: the flow it hands over, the badges it fills, and one player at a time. */
type State = { available: boolean; flowId: string | null; fps: number | null; errors: Record<string, string>; failed: string | null }
const idle: State = { available: true, flowId: null, fps: null, errors: {}, failed: null }

function desktop(first: State = idle) {
  let tell: (s: State) => void = () => {}
  const player = {
    get: vi.fn(async () => first),
    play: vi.fn(async (r: { flowId: string }) => ({ ...idle, flowId: r.flowId })),
    stop: vi.fn(async () => idle),
    onChange: (fn: (s: State) => void) => { tell = fn; return () => {} },
  }
  vi.stubGlobal('electronAPI', { isElectron: true, player })
  return { player, tell: (s: State) => tell(s) }
}

describe('NativePlayButton', () => {
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => vi.unstubAllGlobals())

  async function button(stopEditor = vi.fn()) {
    const flows = useFlowsStore()
    if (!flows.activeFlow) flows.createFlow('Night')
    const w = mount(NativePlayButton, { props: { canPlay: true, stopEditor } })
    await flushPromises()
    return { w, stopEditor }
  }

  it("isn't there on the web, nor in a desktop app without its player", async () => {
    expect((await button()).w.find('button').exists()).toBe(false)
    desktop({ ...idle, available: false })
    expect((await button()).w.find('button').exists()).toBe(false)
  })

  it('stops the editor and hands over the open flow', async () => {
    const { player } = desktop()
    const { w, stopEditor } = await button()
    await w.get('button').trigger('click')
    await flushPromises()
    expect(stopEditor).toHaveBeenCalledOnce()
    const sent = player.play.mock.calls[0][0] as unknown as { flowId: string; flow: string; connections: string }
    expect(sent.flowId).toBe(useFlowsStore().activeFlow!.id)
    expect(JSON.parse(sent.flow).format).toBe('latch-flow')
    expect(JSON.parse(sent.connections)).toEqual([{ id: `mqtt-of-${sent.flowId}` }])
    expect(w.get('button').attributes('aria-label')).toBe('Stop playing natively')
    await w.get('button').trigger('click')
    expect(player.stop).toHaveBeenCalledOnce()
  })

  it("puts a node's error on its badge, and takes it off", async () => {
    const { tell } = desktop()
    await button()
    const error = () => useRuntimeStore().nodeMetrics.get('n1')?.error
    tell({ ...idle, flowId: 'f', errors: { n1: 'no camera' } })
    expect(error()).toBe('no camera')
    tell({ ...idle, flowId: 'f' })
    expect(error()).toBeNull()
  })

  it('says why it failed, once, and gives way to the editor', async () => {
    const { player, tell } = desktop()
    await button()
    tell({ ...idle, failed: 'no display' })
    tell({ ...idle, failed: 'no display' })
    expect(useUIStore().notifications.map((n) => n.message)).toEqual(['Play natively: no display'])
    tell({ ...idle, flowId: 'f' })
    useRuntimeStore().start()
    await flushPromises()
    expect(player.stop).toHaveBeenCalledOnce()
  })
})
