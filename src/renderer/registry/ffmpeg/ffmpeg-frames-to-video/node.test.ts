import { describe, it, expect, beforeEach, vi } from 'vitest'

type Files = Array<{ name: string; data: Uint8Array }>
const h = vi.hoisted(() => ({
  jobs: [] as Array<{ inputs: () => Promise<Files>; args: unknown; out: unknown; resolve: (r: unknown) => void; reject: (e: unknown) => void }>,
}))
vi.mock('@/services/media/ffmpeg', async (orig) => ({
  ...(await orig<typeof import('@/services/media/ffmpeg')>()),
  MAX_INPUT_BYTES: 64,
  useEngine: () => {},
  engineStatus: () => ({ state: 'ready', progress: 1, error: null }),
  runJob: (inputs: () => Promise<Files>, args: unknown, out: unknown) => {
    const job = { inputs, args, out, resolve: (_r: unknown) => {}, reject: (_e: unknown) => {} }
    const result = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject })
    h.jobs.push(job)
    return { result, cancel: () => job.reject(new Error('cancelled')) }
  },
}))

import { zipSync } from 'fflate'
import spec, { sequenceArgs, sequenceFiles } from '@latch/engine-ts/nodes/ffmpeg/ffmpeg-frames-to-video'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { __setFlowsForTest } from '@/services/flowOfNode'

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) }
const png = (n: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, n])
const jpg = (n: number) => new Uint8Array([0xff, 0xd8, 0xff, n])
const zipOf = (files: Record<string, Uint8Array>) => new Blob([zipSync(files) as Uint8Array<ArrayBuffer>], { type: 'application/zip' })

beforeEach(() => {
  resetNodeState()
  h.jobs = []
  __setFlowsForTest({ activeFlowId: 'A', flows: [{ id: 'A', nodes: ['v1', 'v2'].map((id) => ({ id })) }] })
})

describe('ffmpeg-frames-to-video (FFmpeg Frames to Video)', () => {
  it('builds an H.264 MP4 that plays everywhere from a numbered sequence', () => {
    expect(sequenceArgs('png', 24)).toEqual(['-framerate', '24', '-i', 'f%06d.png', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-movflags', '+faststart', 'out.mp4'])
    expect(sequenceArgs('jpg', 0).slice(0, 4)).toEqual(['-framerate', '30', '-i', 'f%06d.jpg'])
  })

  it('numbers a zip’s images in file-name order (Record Video’s PNG sequence), skipping the rest', async () => {
    const zip = zipOf({
      'take/frame-00010.png': png(10),
      'take/frame-00002.png': png(2),
      'take/frame-00001.png': png(1),
      'take/notes.txt': new Uint8Array([1]),
      '__MACOSX/take/._frame-00001.png': png(99),
    })
    const files = await sequenceFiles(zip)
    expect(files.map((f) => [f.name, f.data[4]])).toEqual([['f000001.png', 1], ['f000002.png', 2], ['f000003.png', 10]])
  })

  it('takes a list of images in list order, and says what’s wrong with bad frames', async () => {
    const files = await sequenceFiles([new Blob([jpg(3)]), new Blob([jpg(1)])])
    expect(files.map((f) => [f.name, f.data[3]])).toEqual([['f000001.jpg', 3], ['f000002.jpg', 1]])
    await expect(sequenceFiles([new Blob([png(1)]), new Blob([jpg(2)])])).rejects.toThrow("frame 2 isn't a PNG like the first")
    await expect(sequenceFiles([new Blob(['GIF89a'])])).rejects.toThrow('must be PNG or JPEG')
    await expect(sequenceFiles(new Blob(['not a zip']))).rejects.toThrow('must be a zip of images')
    await expect(sequenceFiles(zipOf({ 'a.txt': new Uint8Array([1]) }))).rejects.toThrow('no PNG or JPEG frames')
    await expect(sequenceFiles([42])).rejects.toThrow('every item in the list must be an image')
    // Each frame is small, but together they're over the limit (64 bytes in this test).
    await expect(sequenceFiles(Array.from({ length: 20 }, (_, i) => new Blob([png(i)])))).rejects.toThrow('too big for FFmpeg here')
  })

  it('refuses a zip by the sizes it states, before unpacking anything', async () => {
    // A zip bomb's frames are tiny packed and huge unpacked. This one's data is broken too, so
    // reading it would fail differently: refusing it first is what says nothing was unpacked.
    const zip = zipSync({ 'a.png': new Uint8Array(200) }, { level: 9 })
    zip[30 + 'a.png'.length] = 0xff // the first deflate block: a reserved type, invalid
    await expect(sequenceFiles(new Blob([zip as Uint8Array<ArrayBuffer>]))).rejects.toThrow('too big for FFmpeg here')
  })

  it('runs on a zip with the frame rate and the format of its frames, giving an MP4', async () => {
    const zip = zipOf({ 'a/1.jpg': jpg(1), 'a/2.jpg': jpg(2) })
    await runFrames(spec, [{ inputs: { source: zip }, controls: { fps: 12 } }], 'v1')
    await flush()
    expect(h.jobs).toHaveLength(1)
    const job = h.jobs[0]
    const files = await job.inputs()
    expect((job.args as (f: Files) => string[])(files).slice(0, 4)).toEqual(['-framerate', '12', '-i', 'f%06d.jpg'])
    expect(job.out).toBe('out.mp4')
    job.resolve({ data: new Uint8Array([0, 0, 0, 1]), log: [], exitCode: 0 })
    await flush()
    const [o] = await runFrames(spec, [{ inputs: { source: zip }, controls: { fps: 12 } }], 'v1')
    expect([(o.get('file') as Blob).type, o.get('status')]).toEqual(['video/mp4', 'done'])
  })

  it('a list rebuilt every frame with the same images runs once; a new image runs again', async () => {
    const a = 'blob:a'
    const b = 'blob:b'
    await runFrames(spec, [{ inputs: { source: [a, b] } }, { inputs: { source: [a, b] } }, { inputs: { source: [a, b] } }], 'v2')
    await flush()
    expect(h.jobs).toHaveLength(1)
    await runFrames(spec, [{ inputs: { source: [a, b, 'blob:c'] } }], 'v2')
    await flush()
    expect(h.jobs).toHaveLength(2)
    const [o] = await runFrames(spec, [{ inputs: { source: [], run: 1 } }], 'v2')
    expect(o.get('error')).toBe('connect a zip of frames or a list of images to Frames')
  })
})
