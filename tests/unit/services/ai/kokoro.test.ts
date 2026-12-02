import { describe, it, expect, vi, beforeEach } from 'vitest'
import { KOKORO_JS, KOKORO_NOTICE, agreeToKokoro, disposeKokoro, kokoroAgreed, kokoroModule, setKokoroWorkerFactory } from '@/services/ai/kokoro'

/** A stand-in for the Kokoro worker: answers load with progress then voices, and generate with audio. */
class FakeWorker {
  onmessage: ((e: MessageEvent) => void) | null = null
  onerror: ((e: ErrorEvent) => void) | null = null
  posted: Array<Record<string, unknown>> = []
  terminated = false
  postMessage(m: Record<string, unknown>) {
    this.posted.push(m)
    const reply = (d: Record<string, unknown>) => queueMicrotask(() => this.onmessage?.({ data: { id: m.id, ...d } } as MessageEvent))
    if (m.type === 'load') {
      reply({ type: 'progress', status: 'progress', progress: 50 })
      reply({ type: 'result', data: ['af_heart', 'bm_george'] })
    } else if (m.type === 'generate') {
      reply({ type: 'result', data: { audio: new Float32Array([0.5]), sampling_rate: 24000 } })
    }
  }
  terminate() { this.terminated = true }
}

let made: FakeWorker[] = []
beforeEach(() => {
  localStorage.clear()
  disposeKokoro()
  made = []
  setKokoroWorkerFactory(() => {
    const w = new FakeWorker()
    made.push(w)
    return w as unknown as Worker
  })
})

describe('Kokoro (opt in)', () => {
  it('pins kokoro-js to one version and fingerprint', () => {
    expect(KOKORO_JS.url).toBe('https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js')
    expect(KOKORO_JS.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(KOKORO_NOTICE).toMatch(/GPL-3\.0/)
  })

  it('loads nothing until the person agrees, and an agreement holds for that build only', async () => {
    await expect(kokoroModule().KokoroTTS.from_pretrained('m', {})).rejects.toThrow(/GPL/)
    expect(made).toHaveLength(0) // no worker, nothing fetched
    agreeToKokoro()
    expect(kokoroAgreed()).toBe(true)
    localStorage.setItem('latch.kokoro.agreed', 'an older build')
    expect(kokoroAgreed()).toBe(false) // a new pin asks again
  })

  it('loads in the worker with progress, then speaks', async () => {
    agreeToKokoro()
    const progress = vi.fn()
    const tts = await kokoroModule().KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'wasm', progress_callback: progress })
    expect(made).toHaveLength(1)
    expect(made[0].posted[0]).toMatchObject({ type: 'load', url: KOKORO_JS.url, sha256: KOKORO_JS.sha256, dtype: 'q8', device: 'wasm' })
    expect(progress).toHaveBeenCalledWith({ status: 'progress', progress: 50 })
    expect(Object.keys(tts.voices!)).toEqual(['af_heart', 'bm_george'])
    const a = await tts.generate('hello', { voice: 'bm_george', speed: 1.2 })
    expect(a.sampling_rate).toBe(24000)
    expect(made[0].posted[1]).toMatchObject({ type: 'generate', text: 'hello', voice: 'bm_george', speed: 1.2 })
  })

  it('stopping ends the worker and fails what was waiting', async () => {
    agreeToKokoro()
    setKokoroWorkerFactory(() => {
      const w = new FakeWorker()
      w.postMessage = (m) => void w.posted.push(m) // never answers
      made.push(w)
      return w as unknown as Worker
    })
    const p = kokoroModule().KokoroTTS.from_pretrained('m', {})
    await Promise.resolve()
    disposeKokoro()
    await expect(p).rejects.toThrow(/stopped/)
    expect(made[0].terminated).toBe(true)
  })
})
