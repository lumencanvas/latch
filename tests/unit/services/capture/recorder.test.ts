import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const ctx = vi.hoisted(() => ({ raw: {} as Record<string, unknown> }))
vi.mock('tone', () => ({ getContext: () => ({ rawContext: ctx.raw }), connect: vi.fn(), disconnect: vi.fn() }))
vi.mock('@/services/audio/AudioManager', () => ({ audioManager: { getMasterOutput: () => { throw new Error('not started') } } }))

import { audioStreamOf, extensionFor, fileNameFor, setSaveFile, startRecording, type RecorderCtor } from '@/services/capture/recorder'
import { isRecordingOutput, startOutputRecording, stopOutputRecording } from '@/services/capture/outputRecording'
import { getOutputSurface } from '@/services/output/surface'
import { collectedLifecycles } from '@/engine/nodeState'

class FakeTrack {
  stopped = false
  constructor(public kind: string) {}
  stop() { this.stopped = true }
}
class FakeStream {
  constructor(public tracks: FakeTrack[] = []) {}
  getTracks() { return this.tracks }
  getVideoTracks() { return this.tracks.filter((t) => t.kind === 'video') }
  getAudioTracks() { return this.tracks.filter((t) => t.kind === 'audio') }
}
let recorders: Array<{ stream: FakeStream; opts: Record<string, unknown>; started: boolean }> = []
const FakeRecorder = class {
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  mimeType = 'video/webm'
  rec: { stream: FakeStream; opts: Record<string, unknown>; started: boolean }
  constructor(stream: unknown, opts: Record<string, unknown>) {
    this.rec = { stream: stream as FakeStream, opts, started: false }
    recorders.push(this.rec)
  }
  start() { this.rec.started = true }
  stop() {
    this.ondataavailable?.({ data: new Blob(['frames'], { type: 'video/webm' }) })
    this.onstop?.()
  }
} as unknown as RecorderCtor

function canvasWithStream() {
  const c = document.createElement('canvas') as HTMLCanvasElement & { captureStream: (fps?: number) => FakeStream }
  const video = new FakeTrack('video')
  c.captureStream = vi.fn(() => new FakeStream([video]))
  return { canvas: c, video }
}

beforeEach(() => {
  recorders = []
  vi.stubGlobal('MediaStream', FakeStream)
  vi.stubGlobal('MediaRecorder', Object.assign(FakeRecorder, { isTypeSupported: (t: string) => t === 'video/webm;codecs=vp9,opus' || t === 'audio/webm;codecs=opus' }))
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('recorder', () => {
  it('records a canvas and audio into one file, and stops the canvas track after', async () => {
    const { canvas, video } = canvasWithStream()
    const audio = new FakeStream([new FakeTrack('audio')])
    const rec = startRecording({ canvas, fps: 24, audio: audio as unknown as MediaStream, Recorder: FakeRecorder })
    expect(canvas.captureStream).toHaveBeenCalledWith(24)
    expect(recorders[0].stream.getTracks().map((t) => t.kind)).toEqual(['video', 'audio'])
    expect(recorders[0].opts.mimeType).toBe('video/webm;codecs=vp9,opus')
    const blob = await rec.stop()
    expect(await blob.text()).toBe('frames')
    expect(rec.stop()).toBe(rec.stop()) // the same promise
    expect(video.stopped).toBe(true)
    expect(audio.tracks[0].stopped).toBe(false) // the audio's owner stops it
  })

  it('picks an audio type for sound alone, and refuses nothing', () => {
    startRecording({ audio: new FakeStream([new FakeTrack('audio')]) as unknown as MediaStream, Recorder: FakeRecorder })
    expect(recorders[0].opts.mimeType).toBe('audio/webm;codecs=opus')
    expect(() => startRecording({ Recorder: FakeRecorder })).toThrow('Nothing to record')
  })

  it('keeps a sound stream alive with a constant zero, and stops it on release', () => {
    const track = new FakeTrack('audio')
    const keep = { offset: { value: 1 }, connect: vi.fn(), start: vi.fn(), stop: vi.fn(), disconnect: vi.fn() }
    ctx.raw = { createMediaStreamDestination: () => ({ stream: new FakeStream([track]) }), createConstantSource: () => keep }
    try {
      const a = audioStreamOf({} as never)!
      expect([keep.offset.value, keep.start.mock.calls.length, keep.connect.mock.calls.length]).toEqual([0, 1, 1])
      a.release()
      expect(keep.stop).toHaveBeenCalled()
      expect(track.stopped).toBe(true)
    } finally {
      ctx.raw = {}
    }
  })

  it('names files from a template and maps types to extensions', () => {
    const d = new Date(2026, 10, 29, 21, 4, 5)
    expect(fileNameFor('show-{date}', 'webm', d)).toBe('show-2026-11-29.webm')
    expect(fileNameFor('', 'mp4', d)).toBe('latch-2026-11-29-21-04-05.mp4')
    expect(fileNameFor('../a/b:c', 'wav', d)).toBe('-a-b-c.wav')
    expect([extensionFor('video/mp4;codecs=avc1'), extensionFor('audio/ogg;codecs=opus'), extensionFor('video/webm')]).toEqual(['mp4', 'ogg', 'webm'])
  })
})

describe("Main Output's Record", () => {
  it('records the output surface, saves on stop, and finishes when the flow stops or the node goes', async () => {
    const saved: string[] = []
    const restore = setSaveFile((_b, name) => saved.push(name))
    try {
      const surface = getOutputSurface('out-1')
      ;(surface.canvas as HTMLCanvasElement & { captureStream: () => FakeStream }).captureStream = () => new FakeStream([new FakeTrack('video')])
      startOutputRecording('out-1')
      expect(isRecordingOutput('out-1')).toBe(true)
      expect(await stopOutputRecording('out-1')).toMatch(/^latch-.*\.webm$/)
      expect(saved).toHaveLength(1)

      startOutputRecording('out-1')
      for (const l of collectedLifecycles()) l.disposeAll() // Stop
      await new Promise((r) => setTimeout(r, 0))
      expect(isRecordingOutput('out-1')).toBe(false)
      expect(saved).toHaveLength(2)

      startOutputRecording('out-1')
      for (const l of collectedLifecycles()) l.gc(new Set()) // the node was deleted
      await new Promise((r) => setTimeout(r, 0))
      expect(saved).toHaveLength(3)
    } finally {
      restore()
    }
  })
})
