/** Custom nodes from the desktop app's folder and the browser's storage: loading, and what a change does to a node in use. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useNodesStore } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'
import { FakeFolder } from '../../../helpers/fakeFolder'

const kept = vi.hoisted(() => new Map<string, unknown>())
vi.mock('@/services/database', async (original) => ({
  ...await original<object>(),
  customNodeStorage: {
    ids: async () => [...kept.keys()],
    all: async () => [...kept.values()],
    get: async (id: string) => kept.get(id),
    // (A folder's handle is one thing wherever it's kept: Node can't copy a made-up one.)
    save: async ({ link, ...n }: { id: string; link?: object }) => { kept.set(n.id, { ...structuredClone(n), link: link && { ...link } }) },
    delete: async (id: string) => { kept.delete(id) },
  },
}))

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

const pack = (id: string, source: string, file = 'executor.js', extra = {}) =>
  ({ folder: '', stamp: '', definition: definition(id, extra), checked: definition(id, extra) as never, executor: { file, source }, uses: [], elsewhere: false })

describe('custom nodes in the browser', () => {
  const loader = async () => (await import('@/services/customNodes')).getCustomNodeLoader()

  beforeEach(() => { vi.unstubAllGlobals(); kept.clear() })

  it('are added, kept, and there again the next time, never trusted as LATCH’s own', async () => {
    await start()
    expect(names()).toEqual([])
    await (await loader()).add(pack('mine', CODE, 'executor.js', { trust: 'core' }))
    await (await loader()).add(pack('typed', 'export default (): object => ({ out: 2 })', 'executor.ts'))
    expect(names()).toEqual(['mine', 'typed'])
    setActivePinia(createPinia())
    await start()
    expect(names()).toEqual(['mine', 'typed'])
    expect(useNodesStore().getDefinition('mine')!.trust).toBe('community')
    expect(notices()).toEqual([])
  })

  it('one that will not load changes nothing, and says why', async () => {
    await start()
    await (await loader()).add(pack('mine', CODE))
    const before = useNodesStore().getDefinition('mine')
    await expect((await loader()).add(pack('mine', 'export default ('))).rejects.toThrow()
    expect(useNodesStore().getDefinition('mine')).toBe(before)
    expect(kept.get('mine')).toMatchObject({ code: CODE })
  })

  it("can't take the place of one of LATCH's own", async () => {
    await start()
    useNodesStore().register({ ...definition('constant'), platforms: ['web'] } as never)
    await expect((await loader()).add(pack('constant', CODE))).rejects.toThrow("one of LATCH's own")
    expect(kept.size).toBe(0)
  })

  it('a node of one that was removed keeps its settings and wires, and works again once it is back', async () => {
    await start()
    const { useFlowsStore } = await import('@/stores/flows')
    const flows = useFlowsStore()
    const io = { inputs: [{ id: 'in', type: 'number', label: 'In' }], name: 'Mine' }
    await (await loader()).add(pack('mine', CODE, 'executor.js', io))
    flows.createFlow('f')
    const a = flows.addNode('mine', { x: 0, y: 0 }, { speed: 3 })!
    const b = flows.addNode('mine', { x: 0, y: 0 }, { label: 'My name' })!
    flows.addEdge(a.id, 'out', b.id, 'in')
    const data = (id: string) => flows.activeFlow!.nodes.find((n) => n.id === id)!.data

    await (await loader()).remove('mine')
    expect(names()).toEqual([])
    expect(data(a.id)).toMatchObject({ label: 'Unknown: mine', speed: 3, _unknownType: true, _dynamicInputs: [], _dynamicOutputs: [{ id: 'out' }] })
    expect(data(b.id)).toMatchObject({ label: 'My name', _dynamicInputs: [{ id: 'in' }], _dynamicOutputs: [] })

    await (await loader()).add(pack('mine', CODE, 'executor.js', io))
    expect(data(a.id)).toEqual({ nodeType: 'mine', label: 'Mine', speed: 3 })
    expect(data(b.id)).toEqual({ nodeType: 'mine', label: 'My name' })
    expect(flows.activeFlow!.edges).toHaveLength(1)
  })
})

describe('a linked folder', () => {
  let disk: FakeFolder
  const loader = async () => (await import('@/services/customNodes')).getCustomNodeLoader()
  const save = async (path: string, text: string) => { disk.write(path, text); await vi.advanceTimersByTimeAsync(1400) }
  async function link() {
    const { readPackages } = await import('@/services/customNodes/packages')
    const { fromFolder } = await import('@/utils/pickedFiles')
    const { packages } = await readPackages(await fromFolder(disk.handle))
    for (const p of packages) await (await loader()).add(p, disk.handle)
  }

  beforeEach(async () => {
    vi.unstubAllGlobals()
    kept.clear()
    disk = new FakeFolder('work', { 'mine/definition.json': JSON.stringify(definition('mine')), 'mine/executor.js': CODE })
    await start()
    await link()
  })
  afterEach(async () => { await (await loader()).remove('mine') })

  it('is read again when it is saved, and what loaded is kept', async () => {
    await save('mine/definition.json', JSON.stringify(definition('mine', { name: 'Better' })))
    expect(useNodesStore().getDefinition('mine')!.name).toBe('Better')
    await save('mine/executor.js', 'export default () => new Map([["out", 2]])')
    expect((kept.get('mine') as { code: string }).code).toContain('"out", 2')
    expect(notices()).toEqual([])
  })

  it('a mistake in it is told once, and changes neither the node nor what is kept', async () => {
    const before = useNodesStore().getDefinition('mine')
    await save('mine/executor.js', 'export default (')
    expect(notices()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(5000)
    expect(notices()).toHaveLength(1)
    expect(useNodesStore().getDefinition('mine')).toBe(before)
    expect(kept.get('mine')).toMatchObject({ code: CODE })
    disk.files.delete('mine/executor.js')
    await vi.advanceTimersByTimeAsync(1400)
    expect(notices()).toEqual([expect.stringContaining('it has no executor')])
    disk.files.clear()
    await vi.advanceTimersByTimeAsync(1400)
    expect(notices()).toEqual([expect.stringContaining("there's no definition.json in its folder")])
    expect(useNodesStore().getDefinition('mine')).toBe(before)
  })

  it('can turn into no other node', async () => {
    await save('mine/definition.json', JSON.stringify(definition('constant')))
    expect(names()).toEqual(['mine'])
    expect(notices()[0]).toContain('its id is “constant” now')
  })

  it('what was saved while the app was closed is there the next time', async () => {
    disk.write('mine/definition.json', JSON.stringify(definition('mine', { name: 'Better' })))
    setActivePinia(createPinia())
    await start()
    await vi.advanceTimersByTimeAsync(400)
    expect(useNodesStore().getDefinition('mine')!.name).toBe('Better')
  })

  it('waits, still working, until the browser is let read it again, and only a click asks', async () => {
    disk.permission = 'prompt'
    disk.write('mine/definition.json', JSON.stringify(definition('mine', { name: 'Better' })))
    setActivePinia(createPinia())
    await start()
    await vi.advanceTimersByTimeAsync(3000)
    expect(useNodesStore().getDefinition('mine')!.name).toBe('mine')
    expect(disk.asked).toBe(0)
    const [notice] = useUIStore().notifications
    expect(notice.message).toContain('the folder of “mine”')
    await notice.action!.run()
    await vi.advanceTimersByTimeAsync(400)
    expect(disk.asked).toBe(1)
    expect(useNodesStore().getDefinition('mine')!.name).toBe('Better')
    expect(notices()).toEqual([])
  })

  it('is let go of when the node is deleted, or added again without it', async () => {
    const { linkedFolders } = await import('@/services/customNodes/linkedFolders')
    await (await loader()).add({ ...pack('mine', CODE) })
    await save('mine/definition.json', JSON.stringify(definition('mine', { name: 'Better' })))
    expect(useNodesStore().getDefinition('mine')!.name).toBe('mine')
    await link()
    await (await loader()).remove('mine')
    await save('mine/executor.js', CODE)
    expect(names()).toEqual([])
    expect(linkedFolders.links.size).toBe(0)
  })
})
