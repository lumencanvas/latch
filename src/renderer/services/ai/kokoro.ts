/**
 * Kokoro 82M voices for Text to Speech (parity 7.5), opt in. kokoro-js turns text into phonemes with
 * eSpeak NG, which is GPL-3.0, so LATCH (MIT) never bundles it: its self-contained web build loads
 * at run time from jsDelivr, pinned to one version and checked against a SHA-256 before it runs, and
 * only once the person has agreed in this browser (the maintainer's call, 2026-12-02). It runs in its
 * own worker, so synthesis never stalls the frame loop. Weights (Apache-2.0, 92 MB on WASM) come
 * from Hugging Face through kokoro-js.
 */
import type { KokoroModule } from '@hackbuild/speak'

export const KOKORO_JS = {
  url: 'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js',
  sha256: '6067712fe4c43cdb36c762f860a5ab8d96ea1d9c8882466438eb9f3d0d20be8f',
  /** Where its onnxruntime fetches its WASM loader (the transformers.js it bundles). */
  wasmBase: 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.1/dist/',
}

/** Shown before Kokoro loads, and kept with the agreement. */
export const KOKORO_NOTICE =
  'Kokoro speaks through kokoro-js, which turns text into sounds with eSpeak NG, licensed GPL-3.0. ' +
  "LATCH doesn't include it: agreeing loads kokoro-js 1.2.1 from jsDelivr (checked against a known " +
  'fingerprint) and the voice weights (Apache-2.0, about 92 MB) from Hugging Face, in this browser only.'

const KEY = 'latch.kokoro.agreed'

export function kokoroAgreed(): boolean {
  try {
    return globalThis.localStorage?.getItem(KEY) === KOKORO_JS.sha256
  } catch {
    return false
  }
}

/** The person agreed in this browser (for this exact build: a new pin asks again). */
export function agreeToKokoro(): void {
  try {
    globalThis.localStorage?.setItem(KEY, KOKORO_JS.sha256)
  } catch {
    /* storage blocked: it asks again next time */
  }
}

/** Kokoro's better voices (graded C+ and up by its makers), US then UK English. */
export const KOKORO_VOICES: Array<{ value: string; label: string }> = [
  ['af_heart', 'Heart (US, female)'], ['af_bella', 'Bella (US, female)'], ['af_nicole', 'Nicole (US, female, soft)'],
  ['af_aoede', 'Aoede (US, female)'], ['af_kore', 'Kore (US, female)'], ['af_sarah', 'Sarah (US, female)'],
  ['am_fenrir', 'Fenrir (US, male)'], ['am_michael', 'Michael (US, male)'], ['am_puck', 'Puck (US, male)'],
  ['bf_emma', 'Emma (UK, female)'], ['bf_isabella', 'Isabella (UK, female)'], ['bm_george', 'George (UK, male)'],
  ['bm_fable', 'Fable (UK, male)'],
].map(([value, label]) => ({ value, label }))

// ---- the worker, behind kokoro-js's own shape so @hackbuild/speak's kokoroEngine drives it ----

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; progress?: (p: { status?: string; progress?: number }) => void }

let worker: Worker | null = null
let nextId = 0
const pending = new Map<number, Pending>()

/** Made by a factory so tests can stand in for the worker. */
let makeWorker = () => new Worker(new URL('./kokoro.worker.ts', import.meta.url), { type: 'module' })
export function setKokoroWorkerFactory(f: () => Worker): void {
  makeWorker = f
}

function call<T>(msg: Record<string, unknown>, progress?: Pending['progress'], transfer: Transferable[] = []): Promise<T> {
  if (!worker) {
    worker = makeWorker()
    worker.onmessage = (e: MessageEvent) => {
      const d = e.data as { id: number; type: string; data?: unknown; error?: string; status?: string; progress?: number }
      const p = pending.get(d.id)
      if (!p) return
      if (d.type === 'progress') return p.progress?.({ status: d.status, progress: d.progress })
      pending.delete(d.id)
      if (d.type === 'error') p.reject(new Error(d.error))
      else p.resolve(d.data)
    }
    worker.onerror = (e) => {
      for (const p of pending.values()) p.reject(new Error(e.message || 'the Kokoro worker failed'))
      pending.clear()
      disposeKokoro()
    }
  }
  const id = ++nextId
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, progress })
    worker!.postMessage({ ...msg, id }, transfer)
  })
}

/** kokoro-js's interface, run in the worker. Refuses until the person has agreed. */
export function kokoroModule(): KokoroModule {
  return {
    KokoroTTS: {
      async from_pretrained(model, o) {
        if (!kokoroAgreed()) throw new Error(KOKORO_NOTICE)
        const progress = o.progress_callback as Pending['progress']
        const voices = await call<string[]>({ type: 'load', ...KOKORO_JS, model, dtype: o.dtype, device: o.device }, progress)
        return {
          voices: Object.fromEntries(voices.map((v) => [v, {}])),
          generate: (text, g) => call<{ audio: Float32Array; sampling_rate: number }>({ type: 'generate', text, voice: g.voice, speed: g.speed }),
        }
      },
    },
  }
}

/** Ends the worker (its model with it). */
export function disposeKokoro(): void {
  worker?.terminate()
  worker = null
  for (const p of pending.values()) p.reject(new Error('Kokoro was stopped'))
  pending.clear()
}
