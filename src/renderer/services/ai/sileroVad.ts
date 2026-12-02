/**
 * Silero VAD v5 for Speech Recognition's Voice mode (parity 7.5), run in the AI worker through
 * `@hackbuild/listen`'s `sileroVad`. One source per stream (it carries Silero's state from frame to
 * frame, so two nodes can't share one), all over one onnxruntime model. Weights: 2.2 MB, MIT, from
 * the silero-vad repository pinned by commit and checked by SHA-256, cached in the weight store.
 */
import { sileroVad, VAD_RECORDS, type OrtLike, type OrtSessionLike, type VadSource } from '@hackbuild/listen'

export const SILERO = VAD_RECORDS[0]
export const VAD_FRAME = 512

export interface VadPool {
  /** Speech probability of each 512-sample frame (16 kHz) in `frames`, in order, for stream `key`. */
  probs(key: string, frames: Float32Array): Promise<number[]>
  release(key: string): void
  releaseAll(): void
}

/**
 * `ort` is onnxruntime-web, or anything shaped like it; `run` serializes session runs (its WASM
 * backend runs one at a time, and the worker's YOLO sessions share it); `bytes` loads the model.
 */
export function createVadPool(
  ort: OrtLike,
  run: (session: OrtSessionLike, feeds: Record<string, unknown>) => Promise<Record<string, { data: ArrayLike<number> }>>,
  bytes: () => Promise<Uint8Array>,
): VadPool {
  let model: Promise<Uint8Array> | null = null
  const sources = new Map<string, Promise<VadSource>>()
  const sessions = new Map<string, OrtSessionLike & { release?: () => Promise<void> }>()
  const free = (key: string) => {
    sources.delete(key)
    const s = sessions.get(key)
    sessions.delete(key)
    // Queued behind any run still going, so a session is never freed mid-run.
    if (s?.release) void run({ run: async () => { await s.release!(); return {} } }, {}).catch(() => {})
  }
  // The session sileroVad creates for a stream: kept for its release, run through the shared queue.
  const ortFor = (key: string): OrtLike => ({
    Tensor: ort.Tensor,
    InferenceSession: {
      create: async (m, o) => {
        const s = await ort.InferenceSession.create(m, o)
        sessions.set(key, s)
        if (!sources.has(key)) free(key) // released while it was being made
        return { run: (feeds) => run(s, feeds) }
      },
    },
  })
  const source = (key: string) => {
    let p = sources.get(key)
    if (!p) {
      if (!model) {
        const m = bytes()
        model = m
        m.catch(() => { if (model === m) model = null }) // let a failed download be tried again
      }
      p = model.then((b) => sileroVad(ortFor(key), b))
      p.catch(() => free(key))
      sources.set(key, p)
    }
    return p
  }
  return {
    async probs(key, frames) {
      const src = await source(key)
      const out: number[] = []
      for (let i = 0; i + VAD_FRAME <= frames.length; i += VAD_FRAME) out.push(await src.prob(frames.subarray(i, i + VAD_FRAME)))
      return out
    },
    release: free,
    releaseAll: () => {
      for (const key of [...new Set([...sources.keys(), ...sessions.keys()])]) free(key)
    },
  }
}
