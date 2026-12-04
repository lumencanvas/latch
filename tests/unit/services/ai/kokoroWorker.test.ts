import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { createHash } from 'node:crypto'

// Kokoro's ONNX Runtime files (transformers.js 3.5.1's, not installed) come through pinnedFetch;
// here it stands in, recording what was asked for, or refusing like a mismatched download.
const pinCalls: string[] = []
let pinFails = false
vi.mock('@/services/security/pinnedFetch', () => ({
  pinnedBlobUrl: async (pin: { url: string }) => {
    pinCalls.push(pin.url)
    if (pinFails) throw new Error("Kokoro's ONNX Runtime's download was incomplete or not the expected file, so it was not run")
    return `blob:pinned/${pin.url.split('/').pop()}`
  },
}))

/**
 * The Kokoro worker never runs a kokoro-js file that doesn't match its pinned fingerprint. Its
 * message handler is driven directly, with fetch standing in for jsDelivr.
 */
const posted: Array<Record<string, unknown>> = []
const realPost = self.postMessage
const realFetch = globalThis.fetch

beforeAll(async () => {
  ;(self as unknown as { postMessage: (m: unknown) => void }).postMessage = (m) => void posted.push(m as Record<string, unknown>)
  await import('@/services/ai/kokoro.worker')
})
afterAll(() => {
  self.postMessage = realPost
  globalThis.fetch = realFetch
})

const send = async (data: Record<string, unknown>) => {
  await (self.onmessage as (e: MessageEvent) => Promise<void>)({ data } as MessageEvent)
  return posted[posted.length - 1]
}

describe('Kokoro worker', () => {
  it('refuses to run a download whose fingerprint differs', async () => {
    const createObjectURL = vi.spyOn(URL, 'createObjectURL')
    globalThis.fetch = vi.fn(async () => new Response('globalThis.ran = true')) as typeof fetch
    const r = await send({ id: 1, type: 'load', url: 'https://cdn.example/kokoro.web.js', sha256: '0'.repeat(64), model: 'm', dtype: 'q8', device: 'wasm' })
    expect(r).toMatchObject({ id: 1, type: 'error' })
    expect(String(r.error)).toMatch(/fingerprint.*not run/)
    expect(createObjectURL).not.toHaveBeenCalled() // never turned into something importable
    expect((globalThis as { ran?: boolean }).ran).toBeUndefined()
  })

  it('says so when the download fails, and will not speak unloaded', async () => {
    globalThis.fetch = vi.fn(async () => new Response('', { status: 503 })) as typeof fetch
    const r = await send({ id: 2, type: 'load', url: 'u', sha256: 'x', model: 'm', dtype: 'q8', device: 'wasm' })
    expect(String(r.error)).toMatch(/didn't download \(503\)/)
    const g = await send({ id: 3, type: 'generate', text: 'hi' })
    expect(String(g.error)).toMatch(/not loaded/)
  })
})

describe('Kokoro worker: its ONNX Runtime', () => {
  // A stand-in for kokoro-js's web build: `env.wasmPaths` as kokoro-js exposes it.
  const source = `let p; export const env = { set wasmPaths(v) { p = v }, get wasmPaths() { return p } };
export const KokoroTTS = { async from_pretrained() { globalThis.__kokoroPaths = p; return { voices: { af_heart: {} }, async generate() { return { audio: new Float32Array(4), sampling_rate: 24000 } } } } };`
  const sha256 = createHash('sha256').update(source).digest('hex')
  const load = (id: number) => send({ id, type: 'load', url: 'https://cdn.example/kokoro.web.js', sha256, model: 'm', dtype: 'q8', device: 'wasm' })

  it('loads no model when its ONNX Runtime files are not the pinned ones', async () => {
    globalThis.fetch = vi.fn(async () => new Response(source)) as typeof fetch
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `data:text/javascript,${encodeURIComponent(source)}`)
    pinFails = true
    const r = await load(9)
    pinFails = false
    pinCalls.length = 0
    expect(r).toMatchObject({ id: 9, type: 'error' })
    expect(String(r.error)).toMatch(/not the expected file, so it was not run/)
    expect((globalThis as { __kokoroPaths?: unknown }).__kokoroPaths).toBeUndefined() // from_pretrained never ran
  })

  it('hands kokoro-js the pinned files before it loads a model', async () => {
    globalThis.fetch = vi.fn(async () => new Response(source)) as typeof fetch
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `data:text/javascript,${encodeURIComponent(source)}`)
    const r = await load(10)
    expect(r).toMatchObject({ id: 10, type: 'result' })
    expect(pinCalls).toEqual([
      'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.1/dist/ort-wasm-simd-threaded.jsep.mjs',
      'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.1/dist/ort-wasm-simd-threaded.jsep.wasm',
    ])
    expect((globalThis as { __kokoroPaths?: unknown }).__kokoroPaths).toEqual({
      mjs: 'blob:pinned/ort-wasm-simd-threaded.jsep.mjs',
      wasm: 'blob:pinned/ort-wasm-simd-threaded.jsep.wasm',
    })
  })
})
