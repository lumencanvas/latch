import { describe, it, expect, beforeEach, vi } from 'vitest'

const gains: Array<{ dispose: ReturnType<typeof vi.fn> }> = []
vi.mock('tone', () => ({
  getContext: () => ({ rawContext: { createMediaStreamSource: () => ({ disconnect: vi.fn() }) } }),
  Gain: class {
    dispose = vi.fn()
    constructor() {
      gains.push(this)
    }
  },
  connect: vi.fn(),
}))
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({ getThreeShaderRenderer: () => ({}) }))
vi.mock('@latch/engine-ts/shared/visual/shared', () => ({ resolveEffectSource: vi.fn(() => ({ tex: 'frame', w: 1920, h: 1080 })) }))

import { screenShareState } from '@/services/capture/screenShare'
import spec from '@latch/engine-ts/nodes/inputs/screen-capture'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks Tone, so its runs aren't the app's: the vector stories' (on tests/helpers/fakeAudio.ts)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

function fakeTrack(kind: string, label = '') {
  const listeners: Record<string, () => void> = {}
  return {
    kind, label, stop: vi.fn(),
    getSettings: () => ({ displaySurface: 'window' }),
    addEventListener: (type: string, fn: () => void) => { listeners[type] = fn },
    end: () => listeners.ended?.(),
  }
}
function fakeStream(withAudio = false) {
  const video = fakeTrack('video', 'Window: Notes')
  const audio = withAudio ? [fakeTrack('audio')] : []
  // A MediaStream to the DOM (happy-dom checks what goes into srcObject), with fake tracks.
  return Object.setPrototypeOf({
    video, audio,
    getTracks: () => [video, ...audio], getVideoTracks: () => [video], getAudioTracks: () => audio,
  }, MediaStream.prototype) as { video: typeof video; audio: typeof audio } & MediaStream
}
function stubDisplayMedia(impl: () => Promise<unknown>) {
  const getDisplayMedia = vi.fn(impl)
  Object.defineProperty(navigator, 'mediaDevices', { value: { getDisplayMedia }, configurable: true })
  return getDisplayMedia
}

beforeEach(() => {
  resetNodeState()
  gains.length = 0
  HTMLMediaElement.prototype.play = vi.fn(async () => {})
})

describe('screen-capture (Screen Capture)', () => {
  it('outputs nothing until a screen is picked', async () => {
    const [out] = await runFrames(spec, [{}], 's1')
    expect([out.get('texture'), out.get('sharing')]).toEqual([null, false])
  })

  it('asks for the screen inside the click, then outputs its frames', async () => {
    const stream = fakeStream()
    const gdm = stubDisplayMedia(async () => stream)
    const done = spec.actions!.pick('s2')
    expect(gdm).toHaveBeenCalledTimes(1) // synchronously, within the gesture
    expect(await done).toBe('Sharing a window')
    const [out] = await runFrames(spec, [{}], 's2')
    expect([out.get('texture'), out.get('width'), out.get('sharing'), out.get('audio')]).toEqual(['frame', 1920, true, null])
  })

  it('ends the share on Stop sharing, on the browser\'s own stop, and when the flow stops', async () => {
    const a = fakeStream()
    stubDisplayMedia(async () => a)
    await spec.actions!.pick('s3')
    expect(await spec.actions!.stop('s3')).toBe('Stopped sharing')
    expect(a.video.stop).toHaveBeenCalled()

    const b = fakeStream()
    stubDisplayMedia(async () => b)
    await spec.actions!.pick('s3')
    b.video.end()
    expect(screenShareState.has('s3')).toBe(false)

    const c = fakeStream(true)
    stubDisplayMedia(async () => c)
    await spec.actions!.pick('s3')
    const [out] = await runFrames(spec, [{}], 's3')
    expect(out.get('audio')).toBe(gains[0])
    resetNodeState() // Stop / delete
    expect(c.video.stop).toHaveBeenCalled()
    expect(c.audio[0].stop).toHaveBeenCalled()
    expect(gains[0].dispose).toHaveBeenCalled()
  })

  it('a new pick replaces the old share; cancelling the picker keeps nothing', async () => {
    const a = fakeStream()
    stubDisplayMedia(async () => a)
    await spec.actions!.pick('s4')
    stubDisplayMedia(async () => fakeStream())
    await spec.actions!.pick('s4')
    expect(a.video.stop).toHaveBeenCalled()

    resetNodeState()
    stubDisplayMedia(async () => { throw new DOMException('denied', 'NotAllowedError') })
    expect(await spec.actions!.pick('s5')).toBe('Not shared')
    expect(screenShareState.has('s5')).toBe(false)
  })

  it('declares the capability', () => {
    expect(spec.requires).toEqual(['screenCapture'])
  })
})
