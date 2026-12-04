/// <reference lib="webworker" />
/**
 * Kokoro's worker: fetches kokoro-js's pinned web build, checks its SHA-256 before running any of
 * it, loads the model and speaks. See `kokoro.ts`. The page sends `load` (after the person agreed)
 * and `generate`; replies carry the request's id.
 */
import { sha256Hex } from '@hackbuild/weights'
import { pinnedBlobUrl } from '../security/pinnedFetch'
import { KOKORO_TRANSFORMERS as RT, pinOf } from '../security/runtimePins'

interface Tts {
  generate(text: string, o: { voice?: string; speed?: number }): Promise<{ audio: Float32Array; sampling_rate: number }>
  voices?: Record<string, unknown>
}

let tts: Promise<Tts> | null = null

async function load(m: { url: string; sha256: string; model: string; dtype: string; device: string }, id: number): Promise<string[]> {
  if (!tts) {
    const p = (async () => {
      const res = await fetch(m.url)
      if (!res.ok) throw new Error(`kokoro-js didn't download (${res.status})`)
      const bytes = new Uint8Array(await res.arrayBuffer())
      if (sha256Hex(bytes) !== m.sha256) throw new Error("kokoro-js's download doesn't match its fingerprint; it was not run")
      const url = URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' }))
      try {
        const mod = (await import(/* @vite-ignore */ url)) as {
          KokoroTTS: { from_pretrained(id: string, o: Record<string, unknown>): Promise<Tts> }
          /** kokoro-js's `env.wasmPaths` sets its transformers.js's ONNX Runtime `wasm.wasmPaths`. */
          env?: { wasmPaths?: unknown }
        }
        // Its bundled transformers.js (3.5.1) would load ONNX Runtime's loader and WASM from
        // jsDelivr unchecked: hand it the pinned files instead (decision 30), before any session.
        const opts = { cache: RT.cache, what: RT.what }
        const [mjs, wasm] = await Promise.all([
          pinnedBlobUrl(pinOf(RT, 'ort-wasm-simd-threaded.jsep.mjs'), opts),
          pinnedBlobUrl(pinOf(RT, 'ort-wasm-simd-threaded.jsep.wasm'), opts),
        ])
        if (mod.env) mod.env.wasmPaths = { mjs, wasm }
        if ((mod.env?.wasmPaths as { mjs?: unknown } | undefined)?.mjs !== mjs) {
          throw new Error("kokoro-js didn't take the checked ONNX Runtime files, so it was not run")
        }
        return await mod.KokoroTTS.from_pretrained(m.model, {
          dtype: m.dtype,
          device: m.device,
          progress_callback: (q: { status?: string; progress?: number }) => self.postMessage({ id, type: 'progress', status: q.status, progress: q.progress }),
        })
      } finally {
        URL.revokeObjectURL(url)
      }
    })()
    tts = p
    p.catch(() => { if (tts === p) tts = null })
  }
  const t = await tts
  return Object.keys(t.voices ?? { af_heart: {} })
}

self.onmessage = async (e: MessageEvent) => {
  const m = e.data as { id: number; type: string } & Record<string, unknown>
  try {
    if (m.type === 'load') {
      self.postMessage({ id: m.id, type: 'result', data: await load(m as never, m.id) })
    } else if (m.type === 'generate') {
      if (!tts) throw new Error('kokoro is not loaded')
      const a = await (await tts).generate(String(m.text), { voice: m.voice as string, speed: m.speed as number })
      const audio = a.audio instanceof Float32Array ? a.audio : Float32Array.from(a.audio as ArrayLike<number>)
      self.postMessage({ id: m.id, type: 'result', data: { audio, sampling_rate: a.sampling_rate } }, [audio.buffer])
    }
  } catch (err) {
    self.postMessage({ id: m.id, type: 'error', error: err instanceof Error ? err.message : String(err) })
  }
}
