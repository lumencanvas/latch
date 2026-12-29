import { beforeEach, describe, expect, it, vi } from 'vitest'

const gpu = vi.hoisted(() => ({ there: true }))
vi.mock('@/services/ai/webgpu', () => ({ isWebGPUAvailable: async () => gpu.there }))

import { existsSync } from 'node:fs'
import { ZONOS_VOICES, clonedVoiceOf, zonosVoiceOf } from '@/services/ai/zonosVoices'
import { cloneVoice, disposeZonos, loadZonos, setZonosWorkerFactory, zonosControls, zonosSpeak } from '@/services/ai/zonos'

type Asked = { type: string; id: number; method: string; path: string; headers: Record<string, string>; body: ArrayBuffer | null; pcm?: Float32Array; pcmSeconds?: number }

/** A stand-in for the engine's worker, answering as its `worker.ts` does: what a request gets is `answers`'. */
class FakeEngine {
  onmessage: ((e: MessageEvent) => void) | null = null
  onerror: ((e: ErrorEvent) => void) | null = null
  posted: Asked[] = []
  terminated = false
  constructor(public file: string) {}
  say(m: object) {
    this.onmessage?.({ data: m } as MessageEvent)
  }
  postMessage(m: Asked) {
    this.posted.push(m)
    queueMicrotask(() => {
      if (m.type === 'init') {
        this.say({ type: 'progress', loaded: 30, total: 120 })
        if (engineFails) this.say({ type: 'fatal', message: engineFails })
        else this.say({ type: 'ready' })
      } else if (m.type === 'req') answers(m, this)
    })
  }
  terminate() { this.terminated = true }
}

let made: FakeEngine[] = []
let engineFails = ''
let answers: (m: Asked, w: FakeEngine) => void
const floats = (...n: number[]) => new Float32Array(n).buffer
const json = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).buffer
const bodyOf = (m: Asked) => JSON.parse(new TextDecoder().decode(m.body!)) as Record<string, unknown>
const asks = () => made[0].posted.filter((m) => m.type === 'req')
const EMBEDDING = Array.from({ length: 192 }, (_, i) => i / 192)
const CLONED = { voice: zonosVoiceOf(clonedVoiceOf(EMBEDDING), ''), language: 'de', mood: '', rate: 1 }

beforeEach(() => {
  disposeZonos()
  gpu.there = true
  engineFails = ''
  made = []
  setZonosWorkerFactory((file) => {
    const w = new FakeEngine(file)
    made.push(w)
    return w as unknown as Worker
  })
  answers = (m, w) => {
    w.say({ type: 'res', id: m.id, status: 200 })
    w.say({ type: 'chunk', id: m.id, data: floats(0.1, 0.2) })
    w.say({ type: 'chunk', id: m.id, data: floats(0.3) })
    w.say({ type: 'end', id: m.id })
  }
})

describe('ZONOS3 Mini in the browser', () => {
  it('has its engine in the app, at the version the script builds', () => {
    expect(existsSync('public/vendor/zonos3/9d9dfaae/worker.js')).toBe(true)
    expect(existsSync('public/vendor/zonos3/9d9dfaae/codec-worker.js')).toBe(true)
  })

  it('downloads nothing without WebGPU, and says so', async () => {
    gpu.there = false
    await expect(loadZonos()).rejects.toThrow(/WebGPU/)
    expect(made).toHaveLength(0)
  })

  it('loads once for everyone who asks, from pinned weights, saying how far it is', async () => {
    const [a, b] = [vi.fn(), vi.fn()]
    await Promise.all([loadZonos(a), loadZonos(b)])
    expect(made.map((w) => w.file)).toEqual(['worker.js', 'codec-worker.js'])
    expect((made[0].posted[0] as unknown as { base: string }).base).toMatch(/ZONOS3-Mini\/resolve\/[0-9a-f]{40}\/web\/$/)
    expect(a).toHaveBeenCalledWith(25)
    expect(b).toHaveBeenCalledWith(25)
  })

  it('speaks as a cloned voice: its numbers in a .npy, the samples as they come', async () => {
    const parts: number[][] = []
    for await (const s of zonosSpeak('Guten Tag', CLONED)) parts.push([...s].map((x) => Math.round(x * 10) / 10))
    expect(parts).toEqual([[0.1, 0.2], [0.3]])
    const body = bodyOf(asks()[0])
    expect(body).toMatchObject({ text: 'Guten Tag', language: 'de', speaker_mode: 'embedding', stream: true, format: 'pcm' })
    expect(body).not.toHaveProperty('controls') // as it reads
    const file = Uint8Array.from(atob(body.speaker_embedding_base64 as string), (c) => c.charCodeAt(0))
    expect(new TextDecoder('latin1').decode(file.slice(1, 6))).toBe('NUMPY')
    expect(new TextDecoder().decode(file.slice(10, 128))).toMatch(/^\{'descr': '<f4', 'fortran_order': False, 'shape': \(192,\), \} +\n$/)
    expect([...new Float32Array(file.slice(128).buffer)]).toEqual([...Float32Array.from(EMBEDDING)])
  })

  it('stopped, it tells the engine, and ends without an error', async () => {
    answers = (m, w) => {
      w.say({ type: 'res', id: m.id, status: 200 })
      w.say({ type: 'chunk', id: m.id, data: floats(0.1) }) // and goes on, were it not stopped
    }
    const stop = new AbortController()
    const heard: number[] = []
    for await (const samples of zonosSpeak('A long one', CLONED, stop.signal)) {
      heard.push(samples.length)
      stop.abort()
    }
    expect(heard).toHaveLength(1)
    expect(made[0].posted.at(-1)).toMatchObject({ type: 'abort', id: asks()[0].id })
  })

  it('says what the engine says is wrong with a request', async () => {
    answers = (m, w) => {
      w.say({ type: 'res', id: m.id, status: 422 })
      w.say({ type: 'chunk', id: m.id, data: json({ detail: [{ msg: 'text is too long' }] }) })
      w.say({ type: 'end', id: m.id })
    }
    await expect(zonosSpeak('x', CLONED).next()).rejects.toThrow('text is too long')
  })

  it('hears a recording, and keeps nothing of the page waiting when the engine dies: the next ask starts another', async () => {
    answers = (m, w) => {
      w.say({ type: 'res', id: m.id, status: 200 })
      w.say({ type: 'chunk', id: m.id, data: json(m.method === 'POST' ? { id: 'spk_1' } : { id: 'spk_1', embedding: EMBEDDING }) })
      w.say({ type: 'end', id: m.id })
    }
    expect(await cloneVoice(new Float32Array(44100))).toEqual(EMBEDDING)
    expect(asks().map((m) => [m.method, m.path])).toEqual([['POST', '/v2/speakers'], ['GET', '/v2/speakers/spk_1/embedding']])
    expect(asks()[0].pcmSeconds).toBe(1)
    answers = (_m, w) => w.say({ type: 'fatal', message: 'the GPU was lost' })
    await expect(cloneVoice(new Float32Array(44100))).rejects.toThrow('the GPU was lost')
    expect(made[0].terminated && made[1].terminated).toBe(true)
    await loadZonos()
    expect(made).toHaveLength(4)
  })

  it('a download that fails is an error, and is tried again', async () => {
    engineFails = 'the weights did not download'
    await expect(loadZonos()).rejects.toThrow('the weights did not download')
    engineFails = ''
    await loadZonos()
    expect(made).toHaveLength(4)
  })
})

describe('what the engine is asked for', () => {
  it('a mood and a pace become its dials, within what its makers call safe', () => {
    expect(zonosControls('', 1)).toEqual({})
    expect(zonosControls('happy', 1)).toEqual({ 'emotions.happy': 4 })
    expect(zonosControls('constructor', 1.2)).toEqual({ 'delivery.tempo': 1 })
    expect(zonosControls('', 0.1)).toEqual({ 'delivery.tempo': -2 })
    expect(zonosControls('', 2)).toEqual({ 'delivery.tempo': 2 })
    expect(zonosControls('', NaN)).toEqual({})
  })

  it('no two presets are the same voice', () => {
    expect(new Set(ZONOS_VOICES.map((v) => v.value)).size).toBe(ZONOS_VOICES.length)
  })
})
