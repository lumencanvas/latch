import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ saves: [] as Array<{ text: Promise<string>; handle: unknown }>, downloads: [] as string[], supported: true }))
vi.mock('browser-fs-access', () => ({
  fileSave: async (blob: Blob, opts: { fileName: string }, existing?: unknown) => {
    h.saves.push({ text: blob.text(), handle: existing ?? null })
    return h.supported ? (existing ?? { name: opts.fileName }) : null
  },
}))

import spec from './node'
import { __resetFileAccessForTest } from '@/services/files/fileAccess'
import { setSaveFile } from '@/services/capture/recorder'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) }

beforeEach(() => {
  resetNodeState()
  __resetFileAccessForTest()
  Object.assign(h, { saves: [], downloads: [], supported: true })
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

  it('a Save during a write saves once more afterwards', async () => {
    await runFrames(spec, [{ inputs: { data: 'a' } }], 's3')
    await spec.actions!.choose('s3', { fileName: 'a.txt' })
    await runFrames(spec, [{ inputs: { data: 'a', save: 1 } }, { inputs: { data: 'b', save: 0 } }, { inputs: { data: 'b', save: 1 } }], 's3')
    await flush()
    expect(h.saves.length).toBe(3) // choose + first save + the queued one
  })
})
