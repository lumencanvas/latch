/** Custom nodes from the desktop app's folder: loading, and what a save does to a node in use. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useNodesStore } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'

interface Package { definition?: unknown; code?: string }
let folder: Record<string, Package>
let touch: (packageName: string) => Promise<void>

const definition = (id: string, extra: object = {}) => ({
  id, name: id, version: '1.0.0', category: 'custom', description: '', icon: 'box', platforms: ['electron'],
  inputs: [], outputs: [{ id: 'out', type: 'number', label: 'Out' }], controls: [], ...extra,
})
const CODE = 'export default () => new Map([["out", 1]])'

async function start() {
  vi.resetModules() // the loader is one for the app: a new one each time
  const { getCustomNodeLoader } = await import('@/services/customNodes')
  await getCustomNodeLoader().initialize()
}

beforeEach(() => {
  vi.useFakeTimers()
  setActivePinia(createPinia())
  folder = {}
  let changed: (e: { packageName: string }) => void = () => {}
  touch = async (packageName) => { changed({ packageName }); changed({ packageName }); await vi.advanceTimersByTimeAsync(300) }
  vi.stubGlobal('electronAPI', { isElectron: true, customNodes: {
    scanDirectory: async () => ({ success: true, packages: Object.keys(folder).filter((p) => folder[p].definition) }),
    readDefinition: async (p: string) => ({ success: true, definition: folder[p].definition }),
    readExecutor: async (p: string) => (folder[p].code === undefined ? { success: false, error: 'no executor' } : { success: true, code: folder[p].code }),
    watchDirectory: async () => ({ success: true }),
    onFileChange: (fn: typeof changed) => { changed = fn; return () => {} },
  } })
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

const names = () => [...useNodesStore().definitions.keys()]
const notices = () => useUIStore().notifications.map((n) => n.message)

describe('custom nodes in the folder', () => {
  it('load at the start, trusted as your own; one with a mistake says so and stops no other', async () => {
    folder = { bad: { definition: definition('bad'), code: 'export default (' }, empty: { definition: definition('empty') }, good: { definition: definition('good', { trust: 'core' }), code: CODE } }
    await start()
    expect(names()).toEqual(['good'])
    expect(useNodesStore().getDefinition('good')!.trust).toBe('local')
    expect(notices()).toHaveLength(2)
    expect(notices()[0]).toMatch(/“bad” didn't load: /)
    expect(notices()[1]).toBe("Custom node “empty” didn't load: no executor")
  })

  it('a mistake while editing leaves the node as it was, and fixing it takes the notice down', async () => {
    folder = { mine: { definition: definition('mine'), code: CODE } }
    await start()
    const before = useNodesStore().getDefinition('mine')
    folder.mine.code = 'export default ('
    await touch('mine')
    expect(useNodesStore().getDefinition('mine')).toBe(before)
    expect(notices()).toHaveLength(1)
    await touch('mine')
    expect(notices()).toHaveLength(1)
    folder.mine = { definition: definition('mine', { name: 'Better' }), code: CODE }
    await touch('mine')
    expect(useNodesStore().getDefinition('mine')!.name).toBe('Better')
    expect(notices()).toEqual([])
  })

  it('a new folder adds its node, a renamed node takes the place of the old one, and a deleted folder takes it away', async () => {
    await start()
    folder.mine = { definition: definition('one'), code: CODE }
    await touch('mine')
    expect(names()).toEqual(['one'])
    folder.mine.definition = definition('two')
    await touch('mine')
    expect(names()).toEqual(['two'])
    delete folder.mine
    await touch('mine')
    expect(names()).toEqual([])
    await touch('notes.txt')
    expect(notices()).toEqual([])
  })
})

it('the browser has no folder: nothing happens', async () => {
  vi.unstubAllGlobals()
  await start()
  expect(names()).toEqual([])
  expect(notices()).toEqual([])
})
