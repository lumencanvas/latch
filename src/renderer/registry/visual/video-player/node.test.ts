import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ running: true, sources: 0, gains: [] as Array<{ gain: { value: number }; connect: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }> }))
vi.mock('tone', () => ({
  getContext: () => ({ rawContext: { createMediaElementSource: () => { h.sources++; return { disconnect: vi.fn() } } } }),
  connect: vi.fn(),
  Gain: class {
    gain: { value: number }
    connect = vi.fn()
    dispose = vi.fn()
    constructor(v: number) {
      this.gain = { value: v }
      h.gains.push(this)
    }
  },
}))
vi.mock('@/services/audio/AudioManager', () => ({
  audioManager: { getMasterOutput: () => { if (!h.running) throw new Error('not started'); return { id: 'master' } } },
}))
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({ getThreeShaderRenderer: () => ({ createTexture: () => ({ dispose() {} }), updateTexture() {} }) }))

import spec from '@latch/engine-ts/nodes/visual/video-player'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks Tone, so its runs aren't the app's: the vector stories' (on tests/helpers/fakeAudio.ts)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

beforeEach(() => {
  resetNodeState()
  Object.assign(h, { running: true, sources: 0, gains: [] })
})

describe('video-player (Video Player) sound', () => {
  it('plays through the master bus once audio runs, with the gain as its volume', async () => {
    const [out] = await runFrames(spec, [{ controls: { url: 'clip.mp4', volume: 0.3 } }], 'vp1')
    const video = out.get('video') as HTMLVideoElement
    expect(out.get('audio')).toBe(h.gains[0])
    expect(h.gains[0].gain.value).toBe(0.3)
    expect(h.gains[0].connect).toHaveBeenCalledWith({ id: 'master' })
    expect([video.volume, video.muted]).toEqual([1, false])
    await runFrames(spec, [{ controls: { url: 'clip.mp4', volume: 0.7 } }], 'vp1')
    expect(h.gains[0].gain.value).toBe(0.7)
  })

  it('reuses the element\'s source after Stop (it can only be made once)', async () => {
    await runFrames(spec, [{ controls: { url: 'clip.mp4' } }], 'vp2')
    // Stop clears the route; the same element is routed again on the next frame.
    const { videoAudioState } = await import('@latch/engine-ts/nodes/visual/video-player')
    videoAudioState.delete('vp2')
    await runFrames(spec, [{ controls: { url: 'clip.mp4' } }], 'vp2')
    expect(h.sources).toBe(1)
    expect(h.gains).toHaveLength(2)
    expect(h.gains[0].dispose).toHaveBeenCalled()
  })

  it('plays directly, at its own volume, until audio starts', async () => {
    h.running = false
    const [out] = await runFrames(spec, [{ controls: { url: 'clip.mp4', volume: 0.4 } }], 'vp3')
    expect(out.get('audio')).toBeNull()
    expect((out.get('video') as HTMLVideoElement).volume).toBe(0.4)
  })
})
