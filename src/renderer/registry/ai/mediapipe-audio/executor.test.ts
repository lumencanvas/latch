/**
 * Audio Classifier's executor against a stand-in MediaPipe service and audio buffer (the summary
 * maths is in node.test.ts). Each classification is finished by hand.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

type Cat = { categoryName: string; score: number }
const h = vi.hoisted(() => ({
  loading: false,
  classify: [] as Array<{
    samples: number
    rate: number
    done: (r: unknown) => void
    fail: (e: Error) => void
  }>,
  connects: [] as Array<{
    source: unknown
    opts: unknown
    done: () => void
    fail: (e: Error) => void
  }>,
  buffer: new Float32Array(16000),
}))
vi.mock('@/services/ai/MediaPipeService', () => ({
  mediaPipeService: {
    isLoading: () => h.loading,
    classifyAudio: (buf: Float32Array, rate: number) =>
      new Promise((done, fail) => h.classify.push({ samples: buf.length, rate, done, fail })),
  },
}))
vi.mock('@latch/engine-ts/services/audio/AudioBufferService', () => ({
  AudioBufferServiceImpl: class {
    connected = false
    connectSource(source: unknown, opts: unknown) {
      return new Promise<void>((done, fail) =>
        h.connects.push({
          source,
          opts,
          done: () => {
            this.connected = true
            done()
          },
          fail,
        })
      )
    }
    getBuffer() {
      return h.buffer
    }
    disconnect() {
      this.connected = false
    }
  },
}))

import spec from '@latch/engine-ts/nodes/ai/mediapipe-audio'
import { disposeAllAINodes, resetAINodeDisposal } from '@latch/engine-ts/shared/ai/shared'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

const tone = () => ({ connect: () => {}, disconnect: () => {} })
let now = 10_000
const frame = (audio: unknown, controls: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: 'ac', inputs: audio ? { audio } : {}, controls })
const flush = () => new Promise((r) => setTimeout(r, 0))
const cats = (...c: Array<[string, number]>): { categories: Cat[] } => ({
  categories: c.map(([categoryName, score]) => ({ categoryName, score })),
})
/** Wired and listening. */
async function listening(src = tone()) {
  await frame(src)
  h.connects.at(-1)!.done()
  await flush()
  return src
}

beforeEach(() => {
  resetNodeState() // Stop
  resetAINodeDisposal() // and Play: its nodes are live again
  h.loading = false
  h.classify.length = 0
  h.connects.length = 0
  h.buffer = new Float32Array(16000)
  now = 10_000
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('mediapipe-audio (Audio Classifier)', () => {
  it('does nothing unwired or turned off, and says when the model is loading', async () => {
    expect((await frame(null)).get('detected')).toBe(false)
    expect((await frame(tone(), { enabled: false })).get('loading')).toBe(false)
    h.loading = true
    expect((await frame(tone())).get('loading')).toBe(true)
    expect(h.connects).toEqual([])
  })

  it('connects to its source once, at 16 kHz, and says so while it does', async () => {
    const src = tone()
    const out = await frame(src)
    expect(out.get('_error')).toBe('Connecting to audio source...')
    await frame(src)
    expect(h.connects.map((c) => [c.source, c.opts])).toEqual([
      [src, { bufferDuration: 2, sampleRate: 16000 }],
    ])
  })

  it('classifies a second of audio each interval and outputs the top classes', async () => {
    const src = await listening()
    expect((await frame(src)).get('loading')).toBe(true)
    expect(h.classify.map((c) => [c.samples, c.rate])).toEqual([[16000, 16000]])
    await frame(src) // still classifying: no second one
    h.classify[0].done(cats(['Speech', 0.8], ['Music', 0.4], ['Silence', 0.1]))
    await flush()
    now += 100
    const out = await frame(src)
    expect([
      out.get('category'),
      out.get('confidence'),
      out.get('isSpeech'),
      out.get('isMusic'),
      out.get('detected'),
    ]).toEqual(['Speech', 0.8, true, true, true])
    expect(h.classify).toHaveLength(1) // under the 500 ms interval
    now += 500
    await frame(src)
    expect(h.classify).toHaveLength(2)
  })

  it('a classification outlasting the interval is not doubled', async () => {
    const src = await listening()
    await frame(src)
    now += 2000
    expect((await frame(src)).get('loading')).toBe(true)
    expect(h.classify).toHaveLength(1)
  })

  it('an empty buffer is not classified', async () => {
    h.buffer = new Float32Array(0)
    const src = await listening()
    await frame(src)
    expect(h.classify).toEqual([])
  })

  it('a classification with nothing in it keeps the last class, not detected', async () => {
    const src = await listening()
    await frame(src)
    h.classify[0].done(cats(['Dog', 0.9]))
    await flush()
    now += 600
    await frame(src)
    h.classify[1].done({ categories: [] })
    await flush()
    now += 100
    const out = await frame(src)
    expect([out.get('category'), out.get('detected')]).toEqual(['Dog', false])
  })

  it('says why classifying failed (a model that would not load), until one works', async () => {
    const src = await listening()
    await frame(src)
    h.classify[0].fail(new Error('Failed to fetch'))
    await flush()
    now += 100
    expect((await frame(src)).get('_error')).toBe('Failed to fetch')
    now += 500
    await frame(src)
    h.classify[1].done(cats(['Speech', 0.8]))
    await flush()
    now += 100
    expect((await frame(src)).get('_error')).toBe(null)
  })

  it('a classification still running at Stop does not come back after it', async () => {
    const src = await listening()
    await frame(src)
    disposeAllAINodes() // Stop
    h.classify[0].done(cats(['Dog', 0.9]))
    await flush()
    resetAINodeDisposal() // Play
    const out = await frame(null)
    expect([out.get('category'), out.get('_error')]).toEqual(['', null])
  })

  it('nor does its failure', async () => {
    const src = await listening()
    await frame(src)
    disposeAllAINodes()
    h.classify[0].fail(new Error('Failed to fetch'))
    await flush()
    resetAINodeDisposal()
    expect((await frame(null)).get('_error')).toBe(null)
  })

  it('a source it could not connect to says why, and is not tried again every frame', async () => {
    const a = tone()
    await frame(a)
    h.connects[0].fail(new Error('No audio context'))
    await flush()
    const out = await frame(a)
    await frame(a)
    expect(out.get('_error')).toBe("Couldn't listen to the audio: No audio context")
    expect(h.connects).toHaveLength(1)
    await frame(tone()) // another source is tried
    expect(h.connects).toHaveLength(2)
  })
})
