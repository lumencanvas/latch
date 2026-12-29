import { describe, it, expect, beforeEach, vi } from 'vitest'

type Files = Array<{ name: string; data: Uint8Array }>
const h = vi.hoisted(() => ({
  jobs: [] as Array<{ inputs: () => Promise<Files>; args: unknown; out: unknown; resolve: (r: unknown) => void; reject: (e: unknown) => void }>,
}))
vi.mock('@/services/media/ffmpeg', async (orig) => ({
  ...(await orig<typeof import('@/services/media/ffmpeg')>()),
  useEngine: () => {},
  engineStatus: () => ({ state: 'ready', progress: 1, error: null }),
  runJob: (inputs: () => Promise<Files>, args: unknown, out: unknown) => {
    const job = { inputs, args, out, resolve: (_r: unknown) => {}, reject: (_e: unknown) => {} }
    const result = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject })
    h.jobs.push(job)
    return { result, cancel: () => job.reject(new Error('cancelled')) }
  },
}))

import { unzipSync } from 'fflate'
import spec, { extractArgs } from '@latch/engine-ts/nodes/ffmpeg/ffmpeg-extract-frames'
import { storedZip } from '@/services/media/storedZip'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { __setFlowsForTest } from '@/services/flowOfNode'
import { collectedLifecycles } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) }
const png = (n: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, n])

beforeEach(() => {
  resetNodeState()
  h.jobs = []
  __setFlowsForTest({ activeFlowId: 'A', flows: [{ id: 'A', nodes: ['x1', 'x2'].map((id) => ({ id })) }] })
})

describe('ffmpeg-extract-frames (FFmpeg Extract Frames)', () => {
  it('builds its arguments: rate, start, size, a cap and the format', () => {
    expect(extractArgs('in.mp4', 0, 1, 0, 100, 'png')).toEqual(['-i', 'in.mp4', '-vf', 'fps=1', '-frames:v', '100', 'f%05d.png'])
    expect(extractArgs('in.webm', 2.5, 0.5, 321, 5000, 'jpg')).toEqual(['-ss', '2.5', '-i', 'in.webm', '-vf', 'fps=0.5,scale=321:-2', '-frames:v', '1000', '-q:v', '3', 'f%05d.jpg'])
    expect(extractArgs('in.mp4', 0, 0, 0, 0, 'png').slice(2, 6)).toEqual(['-vf', 'fps=1', '-frames:v', '1'])
  })

  it('gives each frame as an image URL in order, a count, and a zip of them all', async () => {
    const src = new Blob(['v'], { type: 'video/mp4' })
    await runFrames(spec, [{ inputs: { source: src }, controls: { format: 'png' } }], 'x1')
    await flush()
    expect(h.jobs).toHaveLength(1)
    const job = h.jobs[0]
    expect((job.out as RegExp).test('f00001.png')).toBe(true)
    expect((job.out as RegExp).test('f00001.jpg')).toBe(false)
    expect((job.args as string[]).slice(0, 2)).toEqual(['-i', 'in.mp4'])
    job.resolve({ data: null, files: [{ name: 'f00001.png', data: png(1) }, { name: 'f00002.png', data: png(2) }], log: [], exitCode: 0 })
    await flush()
    const [o] = await runFrames(spec, [{ inputs: { source: src }, controls: { format: 'png' } }], 'x1')
    const frames = o.get('frames') as string[]
    expect([frames.length, o.get('count'), o.get('done'), o.get('status')]).toEqual([2, 2, 1, 'done'])
    expect(frames.every((u) => u.startsWith('blob:'))).toBe(true)
    const zip = unzipSync(new Uint8Array(await (o.get('file') as Blob).arrayBuffer()))
    expect(Object.keys(zip)).toEqual(['f00001.png', 'f00002.png'])
    expect(zip['f00002.png'][4]).toBe(2)
  })

  it('keeps the frames’ URLs across Stop, so Play hands on the same list (no re-run downstream); frees them when replaced or deleted', async () => {
    const revoked: string[] = []
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => { revoked.push(u) })
    const src = new Blob(['v'], { type: 'video/mp4' })
    await runFrames(spec, [{ inputs: { source: src } }], 'x2')
    await flush()
    h.jobs[0].resolve({ data: null, files: [{ name: 'f00001.png', data: png(1) }], log: [], exitCode: 0 })
    await flush()
    const [o] = await runFrames(spec, [{ inputs: { source: src } }], 'x2')
    const first = o.get('frames') as string[]
    resetNodeState() // Stop
    expect(revoked).not.toContain(first[0])
    const [again] = await runFrames(spec, [{ inputs: { source: src } }], 'x2')
    expect(h.jobs.length).toBe(1) // reused, not run again
    expect(again.get('frames')).toEqual(first) // the same URLs: Frames to Video sees the same source
    resetNodeState() // Stop again: still the kept run's, still alive
    expect(revoked).not.toContain(first[0])

    // A new run replaces them: the old URLs go.
    await runFrames(spec, [{ inputs: { source: src, run: TRIGGER } }], 'x2')
    await flush()
    h.jobs[1].resolve({ data: null, files: [{ name: 'f00001.png', data: png(2) }], log: [], exitCode: 0 })
    await flush()
    expect(revoked).toContain(first[0])
    const [third] = await runFrames(spec, [{ inputs: { source: src } }], 'x2')
    const second = (third.get('frames') as string[])[0]

    // Deleted (its node no longer in any flow): the kept run's URLs go too.
    resetNodeState()
    __setFlowsForTest({ activeFlowId: 'A', flows: [{ id: 'A', nodes: [{ id: 'x1' }] }] })
    for (const l of collectedLifecycles()) l.gc(new Set(['x1']))
    expect(revoked).toContain(second)
    revoke.mockRestore()
  })

  it('the zip is made of the frames’ own Blobs: no second copy of the images', async () => {
    const big = new Uint8Array(4000).fill(7)
    const frame = new Blob([big], { type: 'image/png' })
    const RealBlob = globalThis.Blob
    const copied: number[] = []
    globalThis.Blob = class extends RealBlob {
      constructor(parts?: BlobPart[], o?: BlobPropertyBag) {
        super(parts, o)
        for (const p of parts ?? []) if (p instanceof Uint8Array) copied.push(p.byteLength)
      }
    } as typeof Blob
    let zip: Blob
    try { zip = storedZip([{ name: 'f00001.png', data: big, blob: frame }]) } finally { globalThis.Blob = RealBlob }
    expect(copied.every((n) => n < 4000)).toBe(true) // only headers
    const files = unzipSync(new Uint8Array(await zip.arrayBuffer()))
    expect(files['f00001.png']).toEqual(big)
  })
})
