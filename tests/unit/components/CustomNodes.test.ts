/** The custom nodes dialog: what's there, and that a node's code is seen before it runs. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'
import { getCustomNodeLoader } from '@/services/customNodes'
import { fromDrop } from '@/utils/pickedFiles'
import CustomNodes from '@/components/customNodes/CustomNodes.vue'
import { FakeFolder } from '../../helpers/fakeFolder'

vi.mock('@/services/database', async (original) => ({
  ...await original<object>(),
  customNodeStorage: { ids: async () => [], all: async () => [], get: async () => undefined, save: async () => {}, delete: async () => {} },
}))

const definition = (id: string, extra: object = {}) => JSON.stringify({
  id, name: `The ${id}`, version: '1.0.0', category: 'math', description: 'Does it', icon: 'box', platforms: ['web'],
  inputs: [], outputs: [{ id: 'out', type: 'number', label: 'Out' }], controls: [], ...extra,
})
const CODE = 'globalThis.zzRan = true\nexport default () => ({ out: 1 })'
const ran = () => (globalThis as { zzRan?: boolean }).zzRan

let w: VueWrapper
const dialogs = () => [...document.querySelectorAll<HTMLElement>('.dialog')]
const top = () => dialogs().at(-1)!
async function press(name: string): Promise<void> {
  const b = [...top().querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') ?? x.textContent!.trim()) === name)
  b!.click()
  await flushPromises()
}
async function pick(files: Record<string, string>): Promise<void> {
  const input = document.querySelector<HTMLInputElement>('input[multiple]')!
  Object.defineProperty(input, 'files', { configurable: true, value: Object.entries(files).map(([name, text]) => new File([text], name)) })
  input.dispatchEvent(new Event('change'))
  await vi.waitFor(() => { if (dialogs().length < 2 && !document.querySelector('.problem')) throw new Error('not read yet') })
}

beforeEach(async () => {
  delete (globalThis as { zzRan?: boolean }).zzRan
  setActivePinia(createPinia())
  await getCustomNodeLoader().initialize()
  for (const name of [...getCustomNodeLoader().nodes.keys()]) await getCustomNodeLoader().remove(name)
  useUIStore().customNodesOpen = true
  w = mount(CustomNodes, { attachTo: document.body })
  await flushPromises()
})
afterEach(() => { w.unmount(); document.body.innerHTML = '' })

describe('adding one', () => {
  it("shows its code and what it says it will use, and runs none of it until it's accepted", async () => {
    await pick({ 'definition.json': definition('mine', { requires: ['camera'] }), 'executor.js': CODE })
    expect(top().textContent).toContain('Add The mine?')
    expect(top().querySelector('pre')!.textContent).toBe(CODE)
    expect(top().textContent).toContain('Access your camera or microphone')
    expect(top().textContent).toContain('can do anything LATCH can')
    await press('Cancel')
    expect(ran()).toBeUndefined()
    expect(useNodesStore().getDefinition('mine')).toBeUndefined()

    await pick({ 'definition.json': definition('mine'), 'executor.js': CODE })
    await press('Add it')
    expect(ran()).toBe(true)
    expect(dialogs()).toHaveLength(1)
    expect(top().querySelector('.list')!.textContent).toContain('The mine')
    await press('Add The mine to the flow')
    expect(useUIStore().customNodesOpen).toBe(false)
    expect(useUIStore().pendingNodeAdds).toEqual(['mine'])
  })

  it('says why one will not load, and offers no way to keep it', async () => {
    await pick({ 'definition.json': definition('mine'), 'executor.js': 'export default (' })
    await press('Add it')
    expect(top().querySelector('[role="alert"]')!.textContent).toMatch(/It can't be added: /)
    await press('Cancel')
    expect(document.querySelector('.list')).toBeNull()
  })

  it('says it takes the place of the one there is', async () => {
    await pick({ 'definition.json': definition('mine'), 'executor.js': CODE })
    await press('Add it')
    await pick({ 'definition.json': definition('mine', { name: 'Better' }), 'executor.js': CODE })
    expect(top().textContent).toContain('Replace The mine?')
    await press('Replace it')
    expect(useNodesStore().getDefinition('mine')!.name).toBe('Better')
  })
})

it('deleting one says how many nodes are left without it', async () => {
  await pick({ 'definition.json': definition('mine'), 'executor.js': CODE })
  await press('Add it')
  useFlowsStore().createFlow('f')
  for (let i = 0; i < 2; i++) useFlowsStore().addNode('mine', { x: 0, y: 0 })
  await press('Delete The mine')
  expect(top().textContent).toContain('2 nodes in your flows are one.')
  await press('Delete')
  expect(useNodesStore().getDefinition('mine')).toBeUndefined()
  expect(useFlowsStore().activeNodes.every((n) => n.data._unknownType)).toBe(true)
})

it('a dropped folder is read whole, without what a build left in it', async () => {
  const file = (name: string) => ({ isFile: true, name, file: (ok: (f: File) => void) => ok(new File(['x'], name)) })
  const folder = (name: string, ...inside: object[]) => {
    const batches = [inside.slice(0, 1), inside.slice(1), []] // as Chrome gives them: some at a time
    return { isFile: false, name, createReader: () => ({ readEntries: (ok: (e: object[]) => void) => ok(batches.shift() ?? []) }) }
  }
  const entry = folder('n', file('definition.json'), file('executor.js'), folder('target', file('definition.json')), folder('src', file('lib.rs')))
  const files = await fromDrop({ items: [{ webkitGetAsEntry: () => entry }, { webkitGetAsEntry: () => null }] } as unknown as DataTransfer)
  expect(files.map((f) => f.path)).toEqual(['n/definition.json', 'n/executor.js', 'n/src/lib.rs'])
})

describe('linking a folder', () => {
  const button = () => [...top().querySelectorAll('button')].find((b) => b.textContent!.includes('Link a folder'))
  afterEach(() => vi.unstubAllGlobals())

  it('is offered only where the browser can', () => {
    expect(button()).toBeUndefined()
  })

  it('says that later changes run without asking, and shows when the browser has to be asked again', async () => {
    const disk = new FakeFolder('work', { 'mine/definition.json': definition('mine'), 'mine/executor.js': CODE, 'old.zip': 'x' })
    const picked = vi.fn(async () => disk.handle)
    vi.stubGlobal('showDirectoryPicker', picked)
    w.unmount()
    w = mount(CustomNodes, { attachTo: document.body })
    await flushPromises()

    picked.mockRejectedValueOnce(new DOMException('', 'AbortError')) // Cancel, in the browser's own dialog
    await press('Link a folder')
    expect(dialogs()).toHaveLength(1)
    expect(document.querySelector('.problem')).toBeNull()

    await press('Link a folder')
    await vi.waitFor(() => { if (dialogs().length < 2) throw new Error('not read yet') })
    expect(top().textContent).toContain('Whatever is saved there later runs too, without')
    expect(top().querySelector('pre')!.textContent).toBe(CODE)
    expect(ran()).toBeUndefined()
    await press('Link it')
    expect(ran()).toBe(true)
    expect(top().querySelector('.linked')!.textContent).toContain('Read again whenever you save it')

    disk.permission = 'prompt'
    await vi.waitFor(() => { if (!top().querySelector('.linked button')) throw new Error('not looked at yet') }, 2000)
    await press('Read it again')
    expect(disk.asked).toBe(1)
    expect(top().querySelector('.linked button')).toBeNull()
  })
})
