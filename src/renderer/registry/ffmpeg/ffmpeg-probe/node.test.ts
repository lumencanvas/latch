import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('@/services/media/ffmpeg', async (orig) => ({
  ...(await orig<typeof import('@/services/media/ffmpeg')>()),
  useEngine: () => {},
  engineStatus: () => ({ state: 'ready', progress: 1, error: null }),
  toBytes: async () => new Uint8Array([1]),
  runJob: () => ({ cancel: () => {}, result: Promise.resolve({ data: null, exitCode: 1, log: ['  Duration: 00:00:10.00, start: 0', '  Stream #0:0: Video: h264 (High), yuv420p, 640x360, 25 fps', '  Stream #0:1: Audio: aac, 44100 Hz'] }) }),
}))

import spec from '@latch/engine-ts/nodes/ffmpeg/ffmpeg-probe'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

beforeEach(() => resetNodeState())

describe('ffmpeg-probe (FFmpeg Probe)', () => {
  it('describes the file it is given', async () => {
    await runFrames(spec, [{ inputs: { source: 'clip.mp4' } }], 'p1')
    await new Promise((r) => setTimeout(r, 0))
    const [o] = await runFrames(spec, [{ inputs: { source: 'clip.mp4' } }], 'p1')
    expect([o.get('duration'), o.get('width'), o.get('height'), o.get('fps'), o.get('video'), o.get('audio'), o.get('done')]).toEqual([10, 640, 360, 25, 'h264', 'aac', 1])
    expect(o.has('file')).toBe(false)
  })
})
