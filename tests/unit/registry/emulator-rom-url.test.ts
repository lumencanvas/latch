/**
 * EmulatorJS revokes a blob: URL once it has read it, and the asset store hands every caller the
 * same URL for an asset. The Emulator node gives EmulatorJS a copy of its own on each Load, so
 * loading the same ROM again (or anything else showing it) never gets a dead URL.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount, flushPromises } from '@vue/test-utils'

const boots: Array<{ gameUrl: string }> = []
vi.mock('@/services/emulation/emulatorjs', () => ({
  DEFAULT_EJS_DATA: 'https://cdn.emulatorjs.org/4.2.3/data/',
  EmulatorJSLoader: class {
    constructor(private host: HTMLElement) {}
    async boot(o: { gameUrl: string; onStart?: () => void }) { boots.push(o); o.onStart?.() }
    getHost() { return this.host }
    isReady() { return false }
    teardown() {}
    reset() {}
    setVolume() {}
  },
}))
vi.mock('@/services/emulation/emulators', () => ({ registerEmulatorNode: vi.fn(), unregisterEmulator: vi.fn(), getEmulatorLoader: () => null }))

// Stores before the component (circular markRaw import otherwise).
import { useAssetsStore } from '@/stores/assets'
import { useFlowsStore } from '@/stores/flows'
import EmulatorNode from '@/registry/emulation/emulator/EmulatorNode.vue'

const SHARED = 'blob:asset-store-url'
let made = 0
beforeEach(() => {
  setActivePinia(createPinia())
  boots.length = 0
  made = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:own-${++made}`)
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  globalThis.fetch = vi.fn(async () => new Response('rom bytes')) as typeof fetch
})
afterEach(() => vi.restoreAllMocks())

describe('Emulator node ROM URL', () => {
  it("hands EmulatorJS a URL of its own each Load and never revokes the asset's", async () => {
    useFlowsStore()
    const assets = useAssetsStore()
    assets.assets = [{ id: 'rom1', name: 'game.nes' } as never]
    vi.spyOn(assets, 'getAssetUrl').mockResolvedValue(SHARED)
    const w = mount(EmulatorNode as unknown as Record<string, unknown>, {
      props: { id: 'emu1', type: 'emulator', data: { rom: 'rom1', volume: 0 }, selected: false },
      global: { stubs: { Handle: true } },
    })
    await flushPromises()
    const load = w.find('button[title="Load ROM"]')

    await load.trigger('click')
    await flushPromises()
    await load.trigger('click')
    await flushPromises()

    expect(boots.map((b) => b.gameUrl)).toEqual(['blob:own-1', 'blob:own-2'])
    expect(fetch).toHaveBeenCalledWith(SHARED)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:own-1')
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(SHARED)
    w.unmount()
  })
})
