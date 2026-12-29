import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ saves: [] as Array<{ text: Promise<string>; handle: unknown }>, downloads: [] as string[], supported: true, delay: 0 }))
vi.mock('browser-fs-access', () => ({
  fileSave: async (blob: Blob, opts: { fileName: string }, existing?: unknown) => {
    h.saves.push({ text: blob.text(), handle: existing ?? null })
    if (h.delay) await new Promise((r) => setTimeout(r, h.delay))
    return h.supported ? (existing ?? { name: opts.fileName }) : null
  },
}))

import spec from '@latch/engine-ts/nodes/outputs/file-save'
import { __resetFileAccessForTest } from '@/services/files/fileAccess'
import { setSaveFile } from '@/services/capture/recorder'
import { __setFlowsForTest } from '@/services/flowOfNode'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// Its file pickers are mocks of its own, not the fake's disk: the stories in node.vectors.ts are
// what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) }

const flows = { activeFlowId: 'A', flows: [{ id: 'A', nodes: ['s1', 's2', 's3', 's4', 's5', 'save'].map((id) => ({ id })) }, { id: 'B', nodes: [{ id: 'save' }] }] }

beforeEach(() => {
  resetNodeState()
  __resetFileAccessForTest()
  __setFlowsForTest(flows)
  flows.activeFlowId = 'A'
  Object.assign(h, { saves: [], downloads: [], supported: true, delay: 0 })
})

describe('file-save (Save File)', () => {
  it('downloads on Save until a file is chosen', async () => {
    const restore = setSaveFile((_b, name) => h.downloads.push(name))
    try {
      const [out] = await runFrames(spec, [{ inputs: { data: 'x', save: 1 }, controls: { fileName: 'out.txt' } }], 's1')
      await flush()
      expect(h.downloads).toEqual(['out.txt'])
      expect(out.get('file')).toBe('out.txt (downloads)')
      const [next] = await runFrames(spec, [{ inputs: { data: 'x', save: 0 } }], 's1')
      expect(next.get('done')).toBe(1)
    } finally {
      restore()
    }
  })

  it('Choose file saves there at once, and each Save after writes that file in place', async () => {
    await runFrames(spec, [{ inputs: { data: { n: 1 } } }], 's2')
    expect(await spec.actions!.choose('s2', { fileName: 'log.json', format: 'auto' })).toBe('Saving to log.json')
    expect(await h.saves[0].text).toBe('{\n  "n": 1\n}')
    await runFrames(spec, [{ inputs: { data: { n: 2 }, save: 1 } }], 's2')
    await flush()
    expect(h.saves).toHaveLength(2)
    expect(h.saves[1].handle).toEqual({ name: 'log.json' })
    expect(await h.saves[1].text).toBe('{\n  "n": 2\n}')
  })

  it('a Save queued during a write saves the latest Data, not the Data from when it was pressed', async () => {
    await runFrames(spec, [{ inputs: { data: 'a' } }], 's4')
    await spec.actions!.choose('s4', { fileName: 'a.txt' })
    h.saves.length = 0
    h.delay = 40 // a slow disk: the second Save lands while the first write is still going
    await runFrames(spec, [{ inputs: { data: 'b', save: 1 } }, { inputs: { data: 'c', save: 0 } }, { inputs: { data: 'c', save: 1 } }, { inputs: { data: 'd', save: 0 } }], 's4')
    await new Promise((r) => setTimeout(r, 150))
    expect(await h.saves.at(-1)!.text).toBe('d')
  })

  it('Choose file… before any Data picks the file (empty, never "null"), and while stopped saves the last Data', async () => {
    vi.stubGlobal('showSaveFilePicker', async (o: { suggestedName: string }) => ({ name: o.suggestedName }))
    const before = h.saves.length
    expect(await spec.actions!.choose('s5', { fileName: 'x.txt' })).toBe('Will save to x.txt')
    expect(h.saves.length).toBe(before) // nothing written: an existing file keeps its contents
    vi.unstubAllGlobals()
    await runFrames(spec, [{ inputs: { data: 'kept' } }], 's5')
    resetNodeState() // Stop
    expect(await spec.actions!.choose('s5', { fileName: 'x.txt' })).toBe('Saving to x.txt')
    expect(await h.saves.at(-1)!.text).toBe('kept')
  })

  it('a node with the same id in another flow (an imported one) cannot reach the chosen file', async () => {
    await runFrames(spec, [{ inputs: { data: 'secret' } }], 'save')
    await spec.actions!.choose('save', { fileName: 'journal.md' })
    flows.activeFlowId = 'B' // the imported flow, playing, with a node also called "save"
    h.saves.length = 0
    const [o] = await runFrames(spec, [{ inputs: { data: 'overwrite', save: 1 } }], 'save')
    await flush()
    expect(h.saves.some((x) => x.handle)).toBe(false)
    expect(o.get('file')).not.toBe('journal.md')
  })

  it('a flow deleted and re-imported with the same id does not inherit the old flow\'s chosen file', async () => {
    await runFrames(spec, [{ inputs: { data: 'mine' } }], 's1')
    await spec.actions!.choose('s1', { fileName: 'mine.txt' })
    const before = flows.flows[0]
    flows.flows[0] = { id: 'A', nodes: before.nodes.map((n) => ({ ...n })) } // a new flow object, same id and node ids
    const [o] = await runFrames(spec, [{ inputs: { data: 'theirs' } }], 's1')
    expect(o.get('file')).not.toBe('mine.txt')
    flows.flows[0] = before
  })

  it('where files can be saved in place, Save without a chosen file asks for one instead of downloading', async () => {
    vi.stubGlobal('showSaveFilePicker', async () => ({}))
    const restore = setSaveFile((_b, name) => h.downloads.push(name))
    try {
      await runFrames(spec, [{ inputs: { data: 'x', save: 1 } }], 's3')
      await flush()
      const [o] = await runFrames(spec, [{ inputs: { data: 'x', save: 0 } }], 's3')
      expect(h.downloads).toEqual([])
      expect(o.get('error')).toMatch(/Choose file/)
    } finally {
      restore()
      vi.unstubAllGlobals()
    }
  })

  it('a Save during a write saves once more afterwards', async () => {
    await runFrames(spec, [{ inputs: { data: 'a' } }], 's3')
    await spec.actions!.choose('s3', { fileName: 'a.txt' })
    await runFrames(spec, [{ inputs: { data: 'a', save: 1 } }, { inputs: { data: 'b', save: 0 } }, { inputs: { data: 'b', save: 1 } }], 's3')
    await flush()
    expect(h.saves.length).toBe(3) // choose + first save + the queued one
  })
})
