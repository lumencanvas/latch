import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ jobs: [] as Array<{ args: string[]; resolve: (r: unknown) => void; reject: (e: unknown) => void; cancelled: boolean }>, state: 'ready', progress: 1 }))
vi.mock('@/services/media/ffmpeg', async (orig) => ({
  ...(await orig<typeof import('@/services/media/ffmpeg')>()),
  useEngine: () => {},
  engineStatus: () => ({ state: h.state, progress: h.progress, error: null }),
  toBytes: async () => new Uint8Array([1, 2, 3]),
  runJob: (_inputs: unknown, args: string[], _out: string, progress?: (p: number) => void) => {
    const job = { args, resolve: (_r: unknown) => {}, reject: (_e: unknown) => {}, cancelled: false }
    const result = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; progress?.(0.5) })
    h.jobs.push(job)
    return { result, cancel: () => { job.cancelled = true; job.reject(new Error('cancelled')) } }
  },
}))

import spec from '@latch/engine-ts/nodes/ffmpeg/ffmpeg-convert'
import trimSpec, { trimArgs } from '@latch/engine-ts/nodes/ffmpeg/ffmpeg-trim'
import { convertArgs } from './logic'
import { extOf } from '@latch/engine-ts/shared/ffmpeg/shared'
import { lastError, parseProbe } from '@/services/media/ffmpeg'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { __setFlowsForTest } from '@/services/flowOfNode'

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) }

const flows = { activeFlowId: 'A', flows: [{ id: 'A', nodes: ['c1', 'c2', 'c3', 'c4', 'c5', 't1'].map((id) => ({ id })) }] }

beforeEach(() => {
  resetNodeState()
  Object.assign(h, { jobs: [], state: 'ready', progress: 1 })
  __setFlowsForTest(flows)
})

describe('ffmpeg arguments and parsing', () => {
  it('builds each preset, keeping sizes even for H.264', () => {
    expect(convertArgs('mp4', 'in.webm', 'out.mp4', 640, 0)).toEqual(['-i', 'in.webm', '-vf', 'scale=640:-2,pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', 'out.mp4'])
    expect(convertArgs('gif', 'in.mp4', 'out.gif', 0, 0).join(' ')).toContain('fps=12,scale=480:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse')
    expect(convertArgs('mp3', 'in.mp4', 'out.mp3', 0, 0)).toEqual(['-i', 'in.mp4', '-vn', '-c:a', 'libmp3lame', '-q:a', '2', 'out.mp3'])
    expect(trimArgs('in.mp4', 'out.mp4', 2, 5, false)).toEqual(['-ss', '2', '-to', '5', '-i', 'in.mp4', '-c', 'copy', '-avoid_negative_ts', 'make_zero', 'out.mp4'])
    expect(trimArgs('in.mp4', 'out.mp4', 2, 0, true).slice(0, 4)).toEqual(['-i', 'in.mp4', '-ss', '2'])
  })

  it('reads a probe log and picks the error line', () => {
    const log = ['Input #0, matroska,webm, from \'in.webm\':', '  Duration: 00:01:02.50, start: 0.000000, bitrate: N/A', '  Stream #0:0: Video: vp8, yuv420p(tv), 1280x720, SAR 1:1 DAR 16:9, 30 fps, 30 tbr', '  Stream #0:1: Audio: opus, 48000 Hz, stereo', 'At least one output file must be specified']
    expect(parseProbe(log)).toEqual({ duration: 62.5, width: 1280, height: 720, video: 'vp8', audio: 'opus', fps: 30 })
    expect(lastError(['ok', '[mp4 @ 0x1] Invalid data found when processing input', 'done'])).toBe('Invalid data found when processing input')
  })

  it('names inputs by type, file name or URL', () => {
    expect([extOf(new Blob([], { type: 'video/webm;codecs=vp9' })), extOf(new File([], 'clip.MOV')), extOf('blob:x'), extOf('https://a/b/song.mp3?x=1'), extOf('https://a/feed.php')]).toEqual(['webm', 'mov', 'bin', 'mp3', 'bin'])
  })
})

describe('ffmpeg-convert (FFmpeg Convert)', () => {
  it('runs when the source changes, reports progress, and gives a file and URL', async () => {
    const src = new Blob(['x'], { type: 'video/webm' })
    await runFrames(spec, [{ inputs: { source: src }, controls: { preset: 'mp4' } }], 'c1')
    await flush()
    expect(h.jobs).toHaveLength(1)
    expect(h.jobs[0].args).toContain('in.webm')
    const [a] = await runFrames(spec, [{ inputs: { source: src }, controls: { preset: 'mp4' } }], 'c1')
    expect([a.get('busy'), a.get('status')]).toEqual([true, 'working 50%'])
    h.jobs[0].resolve({ data: new Uint8Array([9, 9]), log: [], exitCode: 0 })
    await flush()
    const [b, c] = await runFrames(spec, [{ inputs: { source: src } }, { inputs: { source: src } }], 'c1')
    expect([b.get('done'), c.get('done'), (b.get('file') as Blob).type, String(b.get('url')).startsWith('blob:'), b.get('status')]).toEqual([1, 0, 'video/mp4', true, 'done'])
    expect(h.jobs).toHaveLength(1) // the same source doesn't run again
  })

  it('drops a superseded job, reports failures, and frees the URL on Stop', async () => {
    await runFrames(spec, [{ inputs: { source: 'a.webm' } }], 'c2')
    await runFrames(spec, [{ inputs: { source: 'b.webm' } }], 'c2')
    await flush()
    expect(h.jobs[0].cancelled).toBe(true) // superseded: stopped, not left running
    h.jobs[1].reject(new Error('Invalid data found when processing input'))
    await flush()
    const [o] = await runFrames(spec, [{ inputs: { source: 'b.webm' } }], 'c2')
    expect([o.get('file'), o.get('error'), o.get('status')]).toEqual([null, 'Invalid data found when processing input', 'failed'])
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    await runFrames(spec, [{ inputs: { source: 'c.webm', run: 1 } }], 'c2')
    await flush()
    h.jobs[2].resolve({ data: new Uint8Array([1]), log: [], exitCode: 0 })
    await flush()
    resetNodeState()
    expect(revoke).toHaveBeenCalled()
    revoke.mockRestore()
  })

  it('Stop cancels a running job; Play again with the same source reuses the result; Run forces a new run', async () => {
    const src = new Blob(['x'], { type: 'video/webm' })
    await runFrames(spec, [{ inputs: { source: src } }], 'c5')
    await flush()
    resetNodeState() // Stop mid-job
    expect(h.jobs[0].cancelled).toBe(true)
    await runFrames(spec, [{ inputs: { source: src } }], 'c5')
    await flush()
    h.jobs[1].resolve({ data: new Uint8Array([7]), log: [], exitCode: 0 })
    await flush()
    resetNodeState() // Stop after it finished
    const [again] = await runFrames(spec, [{ inputs: { source: src } }], 'c5')
    expect(h.jobs).toHaveLength(2) // no third run
    expect((again.get('file') as Blob).size).toBe(1)
    await runFrames(spec, [{ inputs: { source: src, run: 1 } }], 'c5')
    expect(h.jobs).toHaveLength(3)
  })

  it('shows the first-use download as status, not as an error', async () => {
    h.state = 'downloading'
    h.progress = 0.4
    const [o] = await runFrames(spec, [{ inputs: { source: 'a.webm' } }], 'c3')
    expect([o.get('status'), o.get('error')]).toEqual(['downloading FFmpeg (first use only) 40%', ''])
  })

  it('waits quietly for a source (an empty URL is not an error)', async () => {
    const [o] = await runFrames(spec, [{ inputs: { source: '' } }], 'c4')
    expect([o.get('status'), o.get('error'), h.jobs.length]).toEqual(['waiting for a source', '', 0])
  })

  it('asks for a source it can use', async () => {
    const [o] = await runFrames(trimSpec, [{ inputs: { source: 42, run: 1 } }], 't1')
    expect(o.get('error')).toMatch(/connect a file/)
  })
})
