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
import spec, { extractArgs } from './node'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { __setFlowsForTest } from '@/services/flowOfNode'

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

  it('frees the frames’ URLs on Stop, and Play again with the same video reuses them without running', async () => {
    const revoked: string[] = []
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => { revoked.push(u) })
    const src = new Blob(['v'], { type: 'video/mp4' })
    await runFrames(spec, [{ inputs: { source: src } }], 'x2')
    await flush()
    h.jobs[0].resolve({ data: null, files: [{ name: 'f00001.png', data: png(1) }], log: [], exitCode: 0 })
    await flush()
    const [o] = await runFrames(spec, [{ inputs: { source: src } }], 'x2')
    const first = (o.get('frames') as string[])[0]
    resetNodeState() // Stop
    expect(revoked).toContain(first)
    const [again] = await runFrames(spec, [{ inputs: { source: src } }], 'x2')
    expect([h.jobs.length, (again.get('frames') as string[]).length]).toEqual([1, 1])
    revoke.mockRestore()
  })
})
