import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({
  saved: [] as string[],
  audio: true,
  pcmStops: 0,
  started: [] as unknown[],
  pcmResolve: null as null | ((v: unknown) => void),
}))
vi.mock('@/services/capture/recorder', () => ({
  startRecording: (o: unknown) => {
    h.started.push(o)
    return { mimeType: 'audio/webm', startedAt: 0, stop: async () => new Blob(['a'], { type: 'audio/webm' }) }
  },
  audioStreamOf: () => (h.audio ? { stream: { id: 'master' }, release: vi.fn() } : null),
  extensionFor: () => 'webm',
  fileNameFor: (t: string, ext: string) => `${t}.${ext}`,
  saveFile: (_b: Blob, name: string) => h.saved.push(name),
}))
vi.mock('@/services/capture/pcmCapture', () => ({
  startPcmCapture: () => new Promise((resolve) => {
    h.pcmResolve = resolve
  }),
}))

import { recordAudioState } from '@/services/capture/audioTakes'
import spec from '@latch/engine-ts/nodes/outputs/record-audio'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

const flush = () => new Promise((r) => setTimeout(r, 0))
const pcm = () => ({ sampleRate: 48000, seconds: 1, error: null, stop: async () => { h.pcmStops++; return new Blob(['w'], { type: 'audio/wav' }) } })

beforeEach(async () => {
  resetNodeState()
  await flush()
  Object.assign(h, { saved: [], audio: true, pcmStops: 0, started: [], pcmResolve: null })
})

describe('record-audio (Record Audio)', () => {
  it('records compressed sound and saves on Stop', async () => {
    await runFrames(spec, [{ inputs: { record: 1 }, controls: { filename: 'take' } }], 'a1')
    expect(h.started[0]).toEqual({ audio: { id: 'master' } })
    await runFrames(spec, [{ inputs: { record: 0, stop: 1 }, controls: { filename: 'take' } }], 'a1')
    await flush()
    expect(h.saved).toEqual(['take.webm'])
  })

  it('records a WAV once the capture starts, and saves it as .wav', async () => {
    await runFrames(spec, [{ inputs: { record: 1 }, controls: { format: 'wav', filename: 'take' } }], 'a2')
    expect(recordAudioState.get('a2')?.status).toBe('starting')
    h.pcmResolve!(pcm())
    await flush()
    const [rec] = await runFrames(spec, [{ inputs: { record: 0 }, controls: { format: 'wav' } }], 'a2')
    expect(rec.get('recording')).toBe(true)
    await runFrames(spec, [{ inputs: { stop: 1 }, controls: { format: 'wav', filename: 'take' } }], 'a2')
    await flush()
    expect(h.saved).toEqual(['take.wav'])
  })

  it('stops a WAV capture that finishes starting after the flow stopped', async () => {
    await runFrames(spec, [{ inputs: { record: 1 }, controls: { format: 'wav' } }], 'a3')
    resetNodeState()
    h.pcmResolve!(pcm())
    await flush()
    expect(h.pcmStops).toBe(1)
  })

  it('says when audio has not started', async () => {
    h.audio = false
    const [out] = await runFrames(spec, [{ inputs: { record: 1 } }], 'a4')
    expect(out.get('status')).toMatch(/audio hasn't started/)
  })
})
