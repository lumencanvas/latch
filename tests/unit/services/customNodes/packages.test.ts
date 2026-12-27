/** Finding custom nodes in what someone picked or dropped, and what an executor.ts becomes. */
import { beforeEach, describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { createPinia, setActivePinia } from 'pinia'
import { readPackages, type PickedFile } from '@/services/customNodes/packages'
import { stripTypes } from '@/services/customNodes/stripTypes'
import { useNodesStore } from '@/stores/nodes'

const definition = (id: string, extra: object = {}) => JSON.stringify({
  id, name: id, version: '1.0.0', category: 'custom', description: '', icon: 'box', platforms: ['web'],
  inputs: [], outputs: [{ id: 'out', type: 'number', label: 'Out' }], controls: [], ...extra,
})
const file = (path: string, content: string | Uint8Array): PickedFile => {
  const bytes = typeof content === 'string' ? strToU8(content) : content
  return { path, size: bytes.length, bytes: async () => bytes }
}
const CODE = 'export default () => ({ out: 1 })'

beforeEach(() => { setActivePinia(createPinia()) })

describe('readPackages', () => {
  it('finds one folder, a folder of them, the two files by themselves, and any of these in a zip', async () => {
    const ids = async (...files: PickedFile[]) => (await readPackages(files)).packages.map((p) => p.checked.id)
    expect(await ids(file('one/definition.json', definition('one')), file('one/executor.js', CODE), file('one/README.md', ''))).toEqual(['one'])
    expect(await ids(
      file('all/a/definition.json', definition('a')), file('all/a/executor.js', CODE),
      file('all/b/definition.json', definition('b')), file('all/b/executor.wasm', new Uint8Array([0])),
    )).toEqual(['a', 'b'])
    expect(await ids(file('definition.json', definition('loose')), file('executor.ts', CODE))).toEqual(['loose'])
    const zip = zipSync({ 'z/definition.json': strToU8(definition('z')), 'z/executor.js': strToU8(CODE), 'z/big.bin': new Uint8Array(10) })
    expect(await ids(file('z.zip', zip))).toEqual(['z'])
  })

  it('leaves what a build or a package manager put there', async () => {
    const { packages } = await readPackages([
      file('n/definition.json', definition('n')), file('n/executor.js', CODE),
      file('n/node_modules/x/definition.json', definition('x')), file('n/node_modules/x/executor.js', CODE),
      file('n/.git/definition.json', '{'),
    ])
    expect(packages.map((p) => p.checked.id)).toEqual(['n'])
  })

  it('says what a node declares, its code as written, and whether it is for this app', async () => {
    const extra = { requires: ['camera'], connections: [{ protocol: 'mqtt', controlId: 'c' }], models: [{ task: 'object-detection' }], platforms: ['electron'] }
    const { packages: [p] } = await readPackages([file('d/definition.json', definition('d', extra)), file('d/executor.js', CODE)])
    expect(p.uses).toEqual(['Use your MQTT connections', 'Access your camera or microphone', 'Download and run the object-detection model'])
    expect(p.executor).toEqual({ file: 'executor.js', source: CODE })
    expect(p.elsewhere).toBe(true)
  })

  it('says why one is no good, without stopping the others', async () => {
    useNodesStore().register(JSON.parse(definition('constant')))
    const { packages, problems } = await readPackages([
      file('good/definition.json', definition('good')), file('good/executor.js', CODE),
      file('none/definition.json', definition('none')),
      file('two/definition.json', definition('two')), file('two/executor.js', CODE), file('two/executor.ts', CODE),
      file('bad/definition.json', '{'), file('bad/executor.js', CODE),
      file('over/definition.json', definition('constant')), file('over/executor.js', CODE),
      file('broken.zip', 'not a zip'),
    ])
    expect(packages.map((p) => p.checked.id)).toEqual(['good'])
    expect(problems).toHaveLength(5)
    expect(problems[0]).toMatch(/^broken\.zip can't be opened: /)
    expect(problems[1]).toBe("“none” can't be added: it has no executor: add one of executor.js, executor.ts, executor.wasm")
    expect(problems[2]).toBe("“two” can't be added: it has more than one executor (executor.js, executor.ts): keep one")
    expect(problems[3]).toMatch(/^“bad” can't be added: /)
    expect(problems[4]).toMatch(/“constant” is one of LATCH's own nodes/)
    expect((await readPackages([file('photo.png', '')])).problems).toEqual(["There's no definition.json in that, so no node."])
  })
})

describe('stripTypes', () => {
  it('takes the types off and nothing else', async () => {
    const js = await stripTypes('import type { X } from "y"\ninterface A { b: number }\nlet n: number = 1\nexport default (ctx: A): { out: number } => ({ out: ctx.b! + (n as number) })\n')
    expect(js.replace(/\s+/g, ' ').trim()).toBe('let n = 1; export default (ctx) => ({ out: ctx.b + n });')
  })

  it('refuses what the desktop app and the native host refuse, and says where', async () => {
    await expect(stripTypes('\nenum A { B }\nexport default () => ({})')).rejects.toThrow('executor.ts, line 2: this needs compiling')
    await expect(stripTypes('class P { constructor(private x: number) {} }\nexport default () => ({})')).rejects.toThrow('line 1: this needs compiling')
    await expect(stripTypes('export default (')).rejects.toThrow(/executor\.ts, line 1: /)
  })
})
