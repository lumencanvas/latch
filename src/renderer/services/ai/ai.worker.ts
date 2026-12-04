/**
 * AI Inference Web Worker
 *
 * Runs Transformers.js inference off the main thread to prevent UI blocking.
 * All model loading and inference happens in this worker.
 */

import { walkLadder, type Rung } from '@hackbuild/models'
import {
  pipeline,
  env,
  AutoProcessor,
  AutoModelForVision2Seq,
  AutoModelForImageTextToText,
  SamModel,
  MultiModalityCausalLM,
  RawImage,
} from '@huggingface/transformers'
import * as ort from 'onnxruntime-web'
import { JSEP_FILES, pinOrtWasm, type OrtWasmEnv } from './ortRuntime'
import { isChatModel } from './textGenFormat'
import { transformersWeightCache, weightStore, type FileProgress } from './weightCache'
import { WeightError, sha256Hex } from '@hackbuild/weights'
import { createVadPool, SILERO } from './sileroVad'
import { ortSeparator, SEGMENT } from '@hackbuild/stems'
import { OverlapAdd, planSegments, loadDsp, type Dsp } from '@hackbuild/audio-dsp'
import dspWasmUrl from '@hackbuild/audio-dsp/audio-dsp.wasm?url'
import * as notes from '@hackbuild/notes'
import type { OrtLike, OrtSessionLike } from '@hackbuild/listen'
import { parseYoloOutput, parseYolov10Output, isYolov10Output, nms, COCO_LABELS } from './yolo'
import { LOW, canReuseEmbedding, gridPoints, labelSize, paintLabels, pickSegments, validRegion, type SegmentCandidate } from './segmentEverything'

// Configure Transformers.js for browser usage
env.allowLocalModels = false
// Browser cache setting - can be toggled at runtime
env.useBrowserCache = true

// Weights go through @hackbuild/weights (resumable, one download across tabs). Files cached
// before the switch are still read from transformers.js's own Cache API, so nothing re-downloads.
// Progress of a store download goes to the load of the model it belongs to.
const storeProgress = new Map<string, (p: FileProgress) => void>()
let weightsReady: Promise<void> | null = null
function useWeightStore(): Promise<void> {
  weightsReady ??= (async () => {
    const store = await weightStore()
    if (!store) return
    let legacy: Cache | null = null
    try { legacy = await caches.open(env.cacheKey) } catch { /* no Cache API */ }
    env.customCache = transformersWeightCache(store, { legacy, onProgress: (p) => storeProgress.get(p.repo)?.(p) })
    env.useCustomCache = env.useBrowserCache
  })()
  return weightsReady
}

// Both copies of ONNX Runtime in this worker load their WASM backend pinned (ortRuntime.ts).
let rawOrtReady: Promise<void> | null = null
/** LATCH's own ORT: its JSEP backend, pinned. */
function pinRawOrt(): Promise<void> {
  if (!rawOrtReady) {
    const p = pinOrtWasm(ort.env.wasm, JSEP_FILES)
    rawOrtReady = p
    p.catch(() => { if (rawOrtReady === p) rawOrtReady = null })
  }
  return rawOrtReady
}

/** A session of LATCH's own ORT, once its runtime is pinned. */
async function createOrtSession(model: string | Uint8Array, opts?: ort.InferenceSession.SessionOptions): Promise<ort.InferenceSession> {
  await pinRawOrt()
  return typeof model === 'string' ? ort.InferenceSession.create(model, opts) : ort.InferenceSession.create(model, opts)
}

let transformersOrtReady: Promise<void> | null = null
/**
 * transformers.js's ORT: the files it chose at import (asyncify; the plain build on Safari before
 * 26 without WebGPU), pinned. `env.backends.onnx` shares its `wasm` settings object with that ORT.
 */
function pinTransformersOrt(progress?: (f: number) => void): Promise<void> {
  if (!transformersOrtReady) {
    const p = pinOrtWasm((env.backends.onnx as { wasm: OrtWasmEnv }).wasm, undefined, progress)
    transformersOrtReady = p
    p.catch(() => { if (transformersOrtReady === p) transformersOrtReady = null })
  }
  return transformersOrtReady
}

// Pipeline cache
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const pipelines = new Map<string, any>()

// Image pixels arrive as a transferred Uint8ClampedArray (zero-copy) or, as a
// fallback, a plain number[]. Use the typed array directly when possible. The
// cast is sound: transferred image buffers are always ArrayBuffer-backed (a
// SharedArrayBuffer can't be transferred), and the number[] path allocates one.
function toPixels(data: Uint8ClampedArray | number[]): Uint8ClampedArray<ArrayBuffer> {
  return (
    data instanceof Uint8ClampedArray ? data : new Uint8ClampedArray(data)
  ) as Uint8ClampedArray<ArrayBuffer>
}

/**
 * SlimSAM's image embedding (the expensive encoder pass), cached on the loaded model. It is reused
 * only when asked (same image) by the same caller (`key`, the node's id): two Segment nodes on
 * different sources share the model, and one mustn't decode against the other's picture.
 */
async function samEmbedding(
  pipe: unknown,
  imageData: { width: number; height: number; data: Uint8ClampedArray | number[] },
  reuse: boolean,
  key: string | undefined,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<{ key: string | undefined; raw: any; inputs: any; emb: any }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sam = pipe as { processor: any; model: any; embedding: any }
  if (!canReuseEmbedding(sam.embedding, reuse, key)) {
    const raw = new RawImage(toPixels(imageData.data), imageData.width, imageData.height, 4).rgb()
    const inputs = await sam.processor(raw)
    sam.embedding = { key, raw, inputs, emb: await sam.model.get_image_embeddings(inputs) }
  }
  return sam.embedding
}

// Message types
interface LoadModelMessage {
  type: 'load'
  id: string
  task: string
  model: string
  options?: {
    device?: 'cpu' | 'webgpu'
    dtype?: string
    useBrowserCache?: boolean
    /** Devices and precisions to try in order (hackbuild rungs), already filtered for this device. */
    ladder?: Rung[]
  }
}

interface InferenceMessage {
  type: 'infer'
  id: string
  task: string
  model: string
  method: string
  args: unknown[]
}

interface UnloadModelMessage {
  type: 'unload'
  id: string
  task: string
  model: string
}

interface CheckModelMessage {
  type: 'check'
  id: string
  task: string
  model: string
}

interface DisposeMessage {
  type: 'dispose'
  id: string
}

interface SetCacheMessage {
  type: 'setCache'
  enabled: boolean
}

interface ClearCacheMessage {
  type: 'clearCache'
  id: string
}

type WorkerMessage = LoadModelMessage | InferenceMessage | UnloadModelMessage | CheckModelMessage | DisposeMessage | SetCacheMessage | ClearCacheMessage

// Response types
interface ProgressResponse {
  type: 'progress'
  id: string
  progress: number
  status?: string
  file?: string
}

interface LoadedResponse {
  type: 'loaded'
  id: string
  success: boolean
  error?: string
  /** The device and precision the model loaded on. */
  used?: { device: string; dtype: unknown } | null
  /** Rungs that failed before it (why a model fell back to the CPU, say). */
  failures?: Array<{ device: string; dtype: unknown; kind: string; error: string }>
}

interface ResultResponse {
  type: 'result'
  id: string
  success: boolean
  data?: unknown
  error?: string
}

interface CheckResponse {
  type: 'checkResult'
  id: string
  loaded: boolean
}

type WorkerResponse = ProgressResponse | LoadedResponse | ResultResponse | CheckResponse

// Post message helper
function respond(response: WorkerResponse): void {
  self.postMessage(response)
}

// Vision-language models (SmolVLM, LFM2-VL) serve two tasks: answering about an image
// (image-text-to-text) and captioning (image-to-text, asked to describe). They load once per
// model whichever task asks, and are disposed when the last task using them unloads.
const VLM_MODEL_RE = /smolvlm|lfm2-vl|qwen3\.5|gemma-4|janus/i
const JANUS_RE = /janus/i
/**
 * Janus-Pro's graphs on the GPU, except the input embeddings on the CPU, as transformers.js's own Janus
 * example and hackbuild's records run it.
 */
function janusDevice(device: string | undefined): unknown {
  return device === 'webgpu'
    ? { prepare_inputs_embeds: 'wasm', language_model: 'webgpu', lm_head: 'webgpu', gen_head: 'webgpu', gen_img_embeds: 'webgpu', image_decode: 'webgpu' }
    : device
}
/** Families transformers.js loads as image-text-to-text models (SmolVLM loads as Vision2Seq). */
const IMAGE_TEXT_RE = /lfm2-vl|qwen3\.5|gemma-4/i
function isVlm(task: string, model: string): boolean {
  return task === 'image-text-to-text' || (task === 'image-to-text' && VLM_MODEL_RE.test(model))
}
const vlmUsers = new Map<string, Set<string>>()
/** The device and precision each loaded model ended up on. */
const usedByKey = new Map<string, { device: string; dtype: unknown }>()

// Get cache key for pipeline
function getCacheKey(task: string, model: string): string {
  return isVlm(task, model) ? `vlm:${model}` : `${task}:${model}`
}

// Handle model loading
async function handleLoad(msg: LoadModelMessage): Promise<void> {
  const key = getCacheKey(msg.task, msg.model)

  // Already loaded?
  if (pipelines.has(key)) {
    vlmUsers.get(key)?.add(msg.task)
    // A shared model (a VLM already loaded for its other task) reports where it actually runs.
    respond({ type: 'loaded', id: msg.id, success: true, used: usedByKey.get(key) ?? null, failures: [] })
    return
  }

  try {

    // Apply cache setting if provided
    if (msg.options?.useBrowserCache !== undefined) {
      env.useBrowserCache = msg.options.useBrowserCache
    }
    await useWeightStore()
    env.useCustomCache = env.useBrowserCache && !!env.customCache

    // Track progress across multiple files
    const fileProgress = new Map<string, number>()

    // Build pipeline options
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pipelineOptions: Record<string, any> = {
      progress_callback: (progress: { status?: string; progress?: number; file?: string; loaded?: number; total?: number }) => {
        const file = progress.file ?? 'default'

        if (progress.status === 'initiate') {
          fileProgress.set(file, 0)
        } else if (progress.status === 'progress') {
          let fileProgressValue = progress.progress ?? 0
          if (progress.loaded !== undefined && progress.total !== undefined && progress.total > 0) {
            fileProgressValue = (progress.loaded / progress.total) * 100
          }
          fileProgress.set(file, Math.min(100, fileProgressValue))
        } else if (progress.status === 'done') {
          fileProgress.set(file, 100)
        }

        // Calculate aggregate progress
        let aggregateProgress = 0
        if (fileProgress.size > 0) {
          let sum = 0
          for (const p of fileProgress.values()) {
            sum += p
          }
          aggregateProgress = sum / fileProgress.size
        }

        aggregateProgress = Math.max(0, Math.min(99, aggregateProgress))

        respond({
          type: 'progress',
          id: msg.id,
          progress: aggregateProgress,
          status: progress.status,
          file: progress.file,
        })
      },
    }

    storeProgress.set(msg.model, (p) => pipelineOptions.progress_callback({ status: 'progress', file: p.file, loaded: p.loaded, total: p.total ?? undefined }))

    // transformers.js's ONNX Runtime, pinned, before its first session (once per worker). Its
    // download shows as one more file; a copy already cached shows nothing.
    let ortDownloading = false
    await pinTransformersOrt((f) => {
      if (f < 1) ortDownloading = true
      if (ortDownloading) pipelineOptions.progress_callback({ status: f < 1 ? 'progress' : 'done', file: 'onnxruntime', progress: f * 100 })
    })

    // One attempt on one device and precision. A ladder walks several; without one (old callers),
    // the single device/dtype from the options is used.
    const attempt = async (device: string | undefined, dtype: unknown) => {
      if (isVlm(msg.task, msg.model) && JANUS_RE.test(msg.model)) {
        // Janus-Pro reading pictures: its own model class and chat format (as Text to Image draws).
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const processor = await (AutoProcessor as any).from_pretrained(msg.model, { progress_callback: pipelineOptions.progress_callback })
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const model = await (MultiModalityCausalLM as any).from_pretrained(msg.model, { progress_callback: pipelineOptions.progress_callback, dtype, device: janusDevice(device) })
        return { processor, model, vlm: true, janusVlm: true, modelId: msg.model }
      }
      if (isVlm(msg.task, msg.model)) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const loadOpts: Record<string, any> = { progress_callback: pipelineOptions.progress_callback }
        if (device) loadOpts.device = device
        loadOpts.dtype = dtype ?? 'fp32'
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const processor = await (AutoProcessor as any).from_pretrained(msg.model, {
          progress_callback: pipelineOptions.progress_callback,
        })
        // LFM2-VL registers under ImageTextToText; SmolVLM under Vision2Seq (it also maps there).
        const Cls = IMAGE_TEXT_RE.test(msg.model) ? AutoModelForImageTextToText : AutoModelForVision2Seq
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const model = await (Cls as any).from_pretrained(msg.model, loadOpts)
        return { processor, model, vlm: true, modelId: msg.model }
      }
      if (msg.task === 'text-to-image') {
        // Janus-Pro: its processor and a multi-modality model. On the GPU, the input-embedding graph
        // runs on the CPU (as transformers.js's own Janus demo does) and the rest on WebGPU.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const processor = await (AutoProcessor as any).from_pretrained(msg.model, { progress_callback: pipelineOptions.progress_callback })
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const loadOpts: Record<string, any> = { progress_callback: pipelineOptions.progress_callback, dtype, device: janusDevice(device) }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const model = await (MultiModalityCausalLM as any).from_pretrained(msg.model, loadOpts)
        return { processor, model, janus: true }
      }
      if (msg.task === 'mask-generation') {
        // SlimSAM: an image encoder (run once per image, cached) and a small prompt decoder.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const processor = await (AutoProcessor as any).from_pretrained(msg.model, { progress_callback: pipelineOptions.progress_callback })
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const loadOpts: Record<string, any> = { progress_callback: pipelineOptions.progress_callback }
        if (device) loadOpts.device = device
        if (dtype !== undefined) loadOpts.dtype = dtype
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const model = await (SamModel as any).from_pretrained(msg.model, loadOpts)
        return { processor, model, sam: true, embedding: null }
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const opts: Record<string, any> = { progress_callback: pipelineOptions.progress_callback }
      if (device) opts.device = device
      if (dtype !== undefined) opts.dtype = dtype
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (pipeline as any)(msg.task, msg.model, opts)
    }

    const ladder = (msg.options?.ladder ?? []).filter((r) => r.device === 'webgpu' || r.device === 'wasm')
    let pipe: unknown
    let used: { device: string; dtype: unknown } | null = null
    let failures: Array<{ device: string; dtype: unknown; kind: string; error: string }> = []
    if (ladder.length) {
      const walked = await walkLadder(msg.model, ladder, (rung) => attempt(rung.device, rung.dtype))
      pipe = walked.value
      used = { device: walked.rung.device, dtype: walked.rung.dtype }
      failures = walked.failures.map((f) => ({ device: f.rung.device, dtype: f.rung.dtype, kind: f.kind, error: f.error.slice(0, 300) }))
    } else {
      const device = msg.options?.device === 'webgpu' ? 'webgpu' : undefined
      const dtype = msg.options?.dtype && msg.options.dtype !== 'fp32' ? msg.options.dtype : undefined
      pipe = await attempt(device, dtype ?? (isVlm(msg.task, msg.model) ? 'fp32' : undefined))
      used = { device: device ?? 'wasm', dtype }
    }
    pipelines.set(key, pipe)
    if (used) usedByKey.set(key, used)
    if (isVlm(msg.task, msg.model)) vlmUsers.set(key, new Set([msg.task]))
    respond({ type: 'loaded', id: msg.id, success: true, used, failures })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[AI Worker] Failed to load model: ${message}`)
    respond({ type: 'loaded', id: msg.id, success: false, error: message })
  } finally {
    storeProgress.delete(msg.model)
  }
}

// ===========================================================================
// YOLO (v8/v9/GELAN) ONNX — raw onnxruntime-web session (not a transformers
// pipeline), on LATCH's own ORT (createOrtSession).
// ===========================================================================

const YOLO_SIZE = 640
// One InferenceSession per model URL, lazily created and shared across calls.
const yoloSessions = new Map<string, Promise<ort.InferenceSession>>()

function getYoloSession(url: string, onProgress?: (fraction: number) => void): Promise<ort.InferenceSession> {
  let p = yoloSessions.get(url)
  if (!p) {
    p = (async () => {
      // WebGPU where the browser has it (the heavy YOLOv9 models are many times faster there and
      // leave the CPU to the rest of the flow); WASM otherwise or if WebGPU can't take the graph.
      const gpu = typeof navigator !== 'undefined' && 'gpu' in navigator
      const opts: ort.InferenceSession.SessionOptions = {
        executionProviders: gpu ? ['webgpu', 'wasm'] : ['wasm'],
        graphOptimizationLevel: 'all',
      }
      // Weights through the store: cached across restarts, resumable, one download across tabs,
      // with progress. A URL the store can't fetch goes straight to onnxruntime as before.
      const store = env.useBrowserCache ? await weightStore() : null
      if (store) {
        try {
          const blob = await store.get(
            { url, licence: 'see the model card' },
            { onProgress: (q) => { if (q.total) onProgress?.(q.loaded / q.total) } },
          )
          return await createOrtSession(new Uint8Array(await blob.arrayBuffer()), opts)
        } catch (e) {
          if (e instanceof WeightError && (e.code === 'quota' || e.code === 'sha256')) throw e
          console.warn('[AI Worker] YOLO weights not from the store, fetching directly:', e)
        }
      }
      return createOrtSession(url, opts)
    })().catch((e) => {
      yoloSessions.delete(url) // don't cache a failed load — allow retry
      throw e
    })
    yoloSessions.set(url, p)
  }
  return p
}

// onnxruntime-web's WASM backend runs one session at a time: a second run() while one is in
// flight (two YOLO nodes, or a model switched mid-run) fails with "Session already started" /
// "Session mismatch". Queue every YOLO run behind the last.
let yoloRunTail: Promise<unknown> = Promise.resolve()
function runYolo(session: ort.InferenceSession, feeds: Record<string, ort.Tensor>): Promise<ort.InferenceSession.OnnxValueMapType> {
  const run = yoloRunTail.then(() => session.run(feeds))
  yoloRunTail = run.catch(() => undefined)
  return run
}

// Silero VAD (Speech Recognition's Voice mode): its small sessions share the same run queue.
const vadPool = createVadPool(
  { Tensor: ort.Tensor, InferenceSession: { create: (m: ArrayBuffer | Uint8Array, o?: Record<string, unknown>) => createOrtSession(m instanceof Uint8Array ? m : new Uint8Array(m), o) } } as unknown as OrtLike,
  (session, feeds) => {
    const run = yoloRunTail.then(() => (session as OrtSessionLike).run(feeds))
    yoloRunTail = run.catch(() => undefined)
    return run
  },
  async () => {
    const ref = { url: SILERO.source.url!, sha256: SILERO.source.sha256!, licence: SILERO.licence }
    const store = env.useBrowserCache ? await weightStore() : null
    if (store) return store.once(ref)
    const res = await fetch(ref.url)
    if (!res.ok) throw new Error(`Silero VAD didn't download (${res.status})`)
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (sha256Hex(bytes) !== ref.sha256) throw new Error("Silero VAD's download doesn't match its checksum")
    return bytes
  },
)

// ---- Stems (plan 7.2): htdemucs splits a 44.1 kHz stereo mix into drums, bass, other, vocals ----

const STEM_PINS: Record<string, { file: string; sha256: string }> = {
  fast: { file: 'htdemucs_fp16weights.onnx', sha256: 'd05c269d0178d2a72ad484b10b11dd370193fc923201c3b27a99f848745db70a' },
  best: { file: 'htdemucs.onnx', sha256: '68d0bf16428ef66e692cdff8a9ccf28f1ef3f69440d57e58605a4cc55fcc5e74' },
}
const STEM_BASE = 'https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/d54ed9eb60e258ea82131c6ee14578628816456a/'
const stemSessions = new Map<string, Promise<ort.InferenceSession>>()

function stemSession(quality: string, onProgress: (f: number) => void): Promise<ort.InferenceSession> {
  const pin = STEM_PINS[quality] ?? STEM_PINS.fast
  let p = stemSessions.get(pin.file)
  if (!p) {
    p = (async () => {
      const ref = { url: STEM_BASE + pin.file, sha256: pin.sha256, licence: 'MIT (htdemucs weights)' }
      const store = env.useBrowserCache ? await weightStore() : null
      let bytes: Uint8Array
      if (store) {
        bytes = new Uint8Array(await (await store.get(ref, { onProgress: (q) => { if (q.total) onProgress(q.loaded / q.total) } })).arrayBuffer())
      } else {
        const res = await fetch(ref.url)
        if (!res.ok) throw new Error(`htdemucs didn't download (${res.status})`)
        bytes = new Uint8Array(await res.arrayBuffer())
        if (sha256Hex(bytes) !== ref.sha256) throw new Error("htdemucs's download doesn't match its checksum")
      }
      // Graph optimization off: at "basic" or "all" this export's session runs out of memory while
      // being built (std::bad_alloc, in Chrome and Node alike); unoptimized it loads and runs.
      const opts = { graphOptimizationLevel: 'disabled' as const, enableCpuMemArena: false }
      if (typeof navigator !== 'undefined' && 'gpu' in navigator) {
        try {
          return await createOrtSession(bytes, { ...opts, executionProviders: ['webgpu'] })
        } catch { /* no usable WebGPU for this graph: WASM below */ }
      }
      return createOrtSession(bytes, { ...opts, executionProviders: ['wasm'] })
    })()
    p.catch(() => stemSessions.delete(pin.file))
    stemSessions.set(pin.file, p)
  }
  return p
}

/** Separations the page stopped (Stop, delete, a new Separate), by their token: checked between segments. */
const cancelledStems = new Set<string>()

async function handleStems(msg: InferenceMessage): Promise<void> {
  const token = (msg.args as unknown[])[3] as string | undefined
  try {
    const [left, right, quality] = msg.args as [Float32Array, Float32Array, string]
    const session = await stemSession(quality, (f) => respond({ type: 'progress', id: msg.id, progress: Math.round(f * 50), status: 'downloading' }))
    const sep = ortSeparator({ session, ort } as unknown as Parameters<typeof ortSeparator>[0])
    const { segments, fade } = planSegments(left.length, SEGMENT, quality === 'best' ? 0.4 : 0.1)
    const acc = new OverlapAdd(left.length, 4, 2, fade)
    for (let k = 0; k < segments.length; k++) {
      if (token && cancelledStems.has(token)) throw new Error('stopped')
      const sg = segments[k]
      const sl = new Float32Array(SEGMENT)
      const sr = new Float32Array(SEGMENT)
      sl.set(left.subarray(sg.start, sg.start + sg.len))
      sr.set(right.subarray(sg.start, sg.start + sg.len))
      // One session run at a time on the shared WASM backend (YOLO, Silero).
      const run = yoloRunTail.then(() => sep.separate(sl, sr))
      yoloRunTail = run.catch(() => undefined)
      const out = await run
      if (out.tracks !== 4) throw new Error(`this model returns ${out.tracks} stems, not 4`)
      acc.add(sg, out.data, out.samples)
      respond({ type: 'progress', id: msg.id, progress: 50 + Math.round((50 * (k + 1)) / segments.length), status: 'separating' })
    }
    if (token && cancelledStems.has(token)) throw new Error('stopped')
    const res = acc.finish() as Float32Array[][]
    const data = res.map(([l, r]) => [l, r])
    self.postMessage({ type: 'result', id: msg.id, success: true, data }, data.flat().map((a) => a.buffer))
  } catch (error) {
    respond({ type: 'result', id: msg.id, success: false, error: error instanceof Error ? error.message : String(error) })
  } finally {
    if (token) cancelledStems.delete(token)
  }
}

// ---- Audio to MIDI (plan 7.3): Spotify's Basic Pitch (Apache-2.0), its own ONNX export ----

const BASIC_PITCH_ONNX = {
  url: 'https://raw.githubusercontent.com/spotify/basic-pitch/fa5997af0a8210982619003269994a1be25eddf3/basic_pitch/saved_models/icassp_2022/nmp.onnx',
  sha256: '2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec',
  licence: 'Apache-2.0 (Basic Pitch)',
}
let pitchSession: Promise<ort.InferenceSession> | null = null
// Static imports: this worker builds as one IIFE file, which can't be split into chunks.
let dspCore: Promise<Dsp> | null = null

async function fetchPinned(ref: { url: string; sha256: string; licence: string }, what: string): Promise<Uint8Array> {
  const store = env.useBrowserCache ? await weightStore() : null
  if (store) return new Uint8Array(await (await store.get(ref)).arrayBuffer())
  const res = await fetch(ref.url)
  if (!res.ok) throw new Error(`${what} didn't download (${res.status})`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (sha256Hex(bytes) !== ref.sha256) throw new Error(`${what}'s download doesn't match its checksum`)
  return bytes
}

/** Notes, drum hits, tempo and a .mid from a mono signal at 22.05 kHz. */
async function handleAudioToMidi(msg: InferenceMessage): Promise<void> {
  try {
    const [mono, opts] = msg.args as [Float32Array, { detail: 'tight' | 'normal' | 'loose'; drums: boolean; melody: boolean; tempo: number }]
    if (!pitchSession) {
      pitchSession = fetchPinned(BASIC_PITCH_ONNX, 'Basic Pitch').then((b) => createOrtSession(b, { executionProviders: ['wasm'] }))
      pitchSession.catch(() => { pitchSession = null })
    }
    if (!dspCore) {
      dspCore = loadDsp({ url: new URL(dspWasmUrl, self.location.href) })
      dspCore.catch(() => { dspCore = null })
    }
    const [session, dsp] = await Promise.all([pitchSession, dspCore])
    const model = {
      batch: 4,
      async run(windows: Float32Array, b: number) {
        // Output names as Basic Pitch's own inference.py maps them: :1 note frames, :2 onsets.
        const r = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', windows, [b, notes.BP_WINDOW, 1]) }, ['StatefulPartitionedCall:1', 'StatefulPartitionedCall:2'])
        return { frames: r['StatefulPartitionedCall:1'].data as Float32Array, onsets: r['StatefulPartitionedCall:2'].data as Float32Array }
      },
    }
    const d = notes.DETAILS[opts.detail] ?? notes.DETAILS.normal
    let pitched: notes.Note[] = []
    if (opts.melody) {
      // One session run at a time on the shared WASM backend.
      const run = yoloRunTail.then(() => notes.runPitch(model, mono, { onProgress: (f) => respond({ type: 'progress', id: msg.id, progress: Math.round(f * 90), status: 'listening' }) }))
      yoloRunTail = run.catch(() => undefined)
      const { frames, onsets } = await run
      pitched = notes.refineNotes(notes.decodeNotes(frames, onsets, d), { mergeGap: d.mergeGap, minDur: d.minDur, harmonics: true })
    }
    const hits = opts.drums ? notes.drumNotes(dsp, mono, notes.BP_RATE) : []
    // The audio's own beat first: a grid fitted to the found notes drifts with stray drum hits.
    const bpm = opts.tempo > 0 ? opts.tempo : notes.estimateTempo(dsp, mono, notes.BP_RATE).bpm || notes.fitGridToNotes(dsp, pitched)?.bpm || 120
    const tracks = [
      ...(pitched.length ? [{ name: 'Notes', notes: pitched }] : []),
      ...(hits.length ? [{ name: 'Drums', notes: hits, drums: true }] : []),
    ]
    const midi = notes.writeMidi(tracks, bpm)
    self.postMessage({ type: 'result', id: msg.id, success: true, data: { notes: pitched, drums: hits, bpm, midi } }, [midi.buffer])
  } catch (error) {
    respond({ type: 'result', id: msg.id, success: false, error: error instanceof Error ? error.message : String(error) })
  }
}

async function handleVad(msg: InferenceMessage): Promise<void> {
  try {
    const [key, frames] = msg.args as [string, Float32Array | number[]]
    const data = msg.method === 'vadRelease'
      ? (vadPool.release(key), true)
      : await vadPool.probs(key, frames instanceof Float32Array ? frames : Float32Array.from(frames))
    respond({ type: 'result', id: msg.id, success: true, data })
  } catch (error) {
    respond({ type: 'result', id: msg.id, success: false, error: error instanceof Error ? error.message : String(error) })
  }
}

// Release a YOLO InferenceSession's WASM heap. The map stores the in-flight
// create() promise, so await it (swallowing a failed load) before release().
async function releaseYoloSession(p: Promise<ort.InferenceSession>): Promise<void> {
  try {
    const session = await p
    await yoloRunTail // never release a session mid-run
    await session.release()
  } catch {
    // load failed or already released — nothing to free
  }
}

// Release every cached YOLO session (worker dispose / cache clear). These hold
// WASM memory (~29–102 MB per model) that the pipelines map cleanup doesn't touch.
function releaseAllYoloSessions(): void {
  for (const p of yoloSessions.values()) void releaseYoloSession(p)
  yoloSessions.clear()
}

// Letterbox an ImageData to 640×640 (aspect-preserving, gray pad) and pack into
// a CHW float32 [1,3,640,640] tensor (RGB, /255). Returns the scale/pad so the
// detections can be mapped back to original-image coordinates.
function letterboxToTensor(img: ImageData): {
  tensor: Float32Array
  scale: number
  padX: number
  padY: number
} {
  const scale = Math.min(YOLO_SIZE / img.width, YOLO_SIZE / img.height)
  const nw = Math.round(img.width * scale)
  const nh = Math.round(img.height * scale)
  const padX = (YOLO_SIZE - nw) / 2
  const padY = (YOLO_SIZE - nh) / 2

  const src = new OffscreenCanvas(img.width, img.height)
  src.getContext('2d')!.putImageData(img, 0, 0)
  const dst = new OffscreenCanvas(YOLO_SIZE, YOLO_SIZE)
  const c = dst.getContext('2d')!
  c.fillStyle = 'rgb(114,114,114)'
  c.fillRect(0, 0, YOLO_SIZE, YOLO_SIZE)
  c.drawImage(src, padX, padY, nw, nh)

  const d = c.getImageData(0, 0, YOLO_SIZE, YOLO_SIZE).data
  const area = YOLO_SIZE * YOLO_SIZE
  const tensor = new Float32Array(3 * area)
  for (let i = 0; i < area; i++) {
    tensor[i] = d[i * 4] / 255 // R plane
    tensor[area + i] = d[i * 4 + 1] / 255 // G plane
    tensor[2 * area + i] = d[i * 4 + 2] / 255 // B plane
  }
  return { tensor, scale, padX, padY }
}

async function handleYoloInfer(msg: InferenceMessage): Promise<void> {
  try {
    const [serialized, options] = msg.args as [
      { width: number; height: number; data: Uint8ClampedArray | number[] },
      { threshold?: number; iou?: number }?,
    ]
    // msg.model carries the model URL.
    let lastPct = -1
    const session = await getYoloSession(msg.model, (f) => {
      const pct = Math.floor(f * 100)
      if (pct === lastPct) return
      lastPct = pct
      respond({ type: 'progress', id: msg.id, progress: pct, status: 'progress' })
    })
    const img = new ImageData(toPixels(serialized.data), serialized.width, serialized.height)
    const { tensor, scale, padX, padY } = letterboxToTensor(img)

    const inputName = session.inputNames[0]
    const feeds: Record<string, ort.Tensor> = {
      [inputName]: new ort.Tensor('float32', tensor, [1, 3, YOLO_SIZE, YOLO_SIZE]),
    }
    const result = await runYolo(session, feeds)
    const output = result[session.outputNames[0]]
    const dims = Array.from(output.dims)
    const data = output.data as Float32Array
    const confThreshold = options?.threshold ?? 0.25

    // YOLOv10 is NMS-free (`[1,300,6]` xyxy+score+class) — threshold + un-letterbox
    // only. v8/v9/GELAN (`[1,84,8400]`) need argmax over classes + per-class NMS.
    const boxes = isYolov10Output(dims)
      ? parseYolov10Output(data, dims, { confThreshold, scale, padX, padY })
      : nms(
          parseYoloOutput(data, dims, {
            confThreshold,
            scale,
            padX,
            padY,
            numClasses: COCO_LABELS.length,
          }),
          options?.iou ?? 0.45
        )
    respond({ type: 'result', id: msg.id, success: true, data: boxes })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[AI Worker] YOLO inference failed:', message)
    respond({ type: 'result', id: msg.id, success: false, error: message })
  }
}

// Handle inference
async function handleInfer(msg: InferenceMessage): Promise<void> {
  // YOLO ONNX runs a raw InferenceSession, not a transformers pipeline.
  if (msg.method === 'detectYolo') {
    await handleYoloInfer(msg)
    return
  }
  if (msg.method === 'audioToMidi') {
    await handleAudioToMidi(msg)
    return
  }
  if (msg.method === 'cancelStems') {
    const token = (msg.args as unknown[])[0]
    if (typeof token === 'string') {
      if (cancelledStems.size > 64) cancelledStems.clear() // tokens of runs that had already finished
      cancelledStems.add(token)
    }
    respond({ type: 'result', id: msg.id, success: true, data: null })
    return
  }
  if (msg.method === 'separateStems') {
    await handleStems(msg)
    return
  }
  if (msg.method === 'vadProbs' || msg.method === 'vadRelease') {
    await handleVad(msg)
    return
  }

  const key = getCacheKey(msg.task, msg.model)
  const pipe = pipelines.get(key)

  if (!pipe) {
    console.error('[AI Worker] Pipeline not found for key:', key)
    respond({
      type: 'result',
      id: msg.id,
      success: false,
      error: `Model not loaded: ${msg.model}`,
    })
    return
  }

  try {
    let result: unknown

    // Handle different inference methods
    switch (msg.method) {
      case 'generateText': {
        const [prompt, options] = msg.args as [string, { maxLength?: number; temperature?: number }?]

        // Chat/instruct models use the messages format (so transformers.js
        // applies the tokenizer's chat template); plain completion models get a
        // raw prompt. Detection lives in textGenFormat.ts (catalog-contract tested).
        let output
        if (isChatModel(msg.model)) {
          // Chat format for models like TinyLlama-Chat
          const messages = [
            { role: 'user', content: prompt }
          ]
          output = await pipe(messages, {
            max_new_tokens: options?.maxLength ?? 100,
            temperature: options?.temperature ?? 0.7,
            do_sample: true,
          })
          // Extract the assistant's response from chat output
          const res = Array.isArray(output) ? output[0] : output
          const generatedMessages = res?.generated_text
          if (Array.isArray(generatedMessages)) {
            // Find the last assistant message
            const assistantMsg = generatedMessages.find((m: { role: string; content: string }) => m.role === 'assistant')
            result = assistantMsg?.content ?? generatedMessages[generatedMessages.length - 1]?.content ?? ''
          } else {
            result = generatedMessages ?? ''
          }
        } else {
          // Plain text format for non-chat models
          output = await pipe(prompt, {
            max_new_tokens: options?.maxLength ?? 100,
            temperature: options?.temperature ?? 0.7,
            do_sample: true,
          })
          const res = Array.isArray(output) ? output[0] : output
          result = res?.generated_text ?? ''
        }

        break
      }

      case 'text2text': {
        const [input, options] = msg.args as [string, { maxLength?: number }?]
        const output = await pipe(input, {
          max_new_tokens: options?.maxLength ?? 100,
        })
        const res = Array.isArray(output) ? output[0] : output
        result = res?.generated_text ?? ''
        break
      }

      case 'classifyImage': {
        const [imageData, topK] = msg.args as [{ width: number; height: number; data: Uint8ClampedArray | number[] }, number]
        // Reconstruct ImageData from serialized format
        const reconstructed = new ImageData(
          toPixels(imageData.data),
          imageData.width,
          imageData.height
        )
        // Convert to canvas for pipeline
        const canvas = new OffscreenCanvas(reconstructed.width, reconstructed.height)
        const ctx = canvas.getContext('2d')!
        ctx.putImageData(reconstructed, 0, 0)
        const output = await pipe(canvas, { topk: topK ?? 5 })
        result = Array.isArray(output) ? output : [output]
        break
      }

      case 'detectObjects': {
        const [imageData, threshold] = msg.args as [{ width: number; height: number; data: Uint8ClampedArray | number[] }, number]
        const reconstructed = new ImageData(
          toPixels(imageData.data),
          imageData.width,
          imageData.height
        )
        const canvas = new OffscreenCanvas(reconstructed.width, reconstructed.height)
        const ctx = canvas.getContext('2d')!
        ctx.putImageData(reconstructed, 0, 0)
        result = await pipe(canvas, { threshold: threshold ?? 0.5 })
        break
      }

      case 'estimateDepth': {
        const [imageData] = msg.args as [{ width: number; height: number; data: Uint8ClampedArray | number[] }]
        const reconstructed = new ImageData(
          toPixels(imageData.data),
          imageData.width,
          imageData.height
        )
        const canvas = new OffscreenCanvas(reconstructed.width, reconstructed.height)
        const ctx = canvas.getContext('2d')!
        ctx.putImageData(reconstructed, 0, 0)
        // Depth pipeline returns { predicted_depth: Tensor, depth: RawImage } — the
        // RawImage is a normalized 0–255 depth map. Ship its raw bytes back.
        const output = await pipe(canvas) as { depth?: { data: Uint8Array | number[]; width: number; height: number; channels: number } }
        const depth = output?.depth
        if (!depth) {
          result = { width: 0, height: 0, data: [], channels: 1 }
        } else {
          result = {
            width: depth.width,
            height: depth.height,
            channels: depth.channels,
            data: Array.from(depth.data),
          }
        }
        break
      }

      case 'analyzeSentiment': {
        const [text] = msg.args as [string]
        const output = await pipe(text)
        result = Array.isArray(output) ? output : [output]
        break
      }

      case 'extractFeatures': {
        const [text] = msg.args as [string]
        const output = await pipe(text, { pooling: 'mean', normalize: true })
        if (output?.data) {
          result = Array.from(output.data)
        } else {
          result = Array.isArray(output) ? output.flat() : []
        }
        break
      }

      case 'generateImage': {
        // Janus-Pro: a prompt becomes 576 image tokens, decoded to a 384×384 picture.
        const [prompt] = msg.args as [string]
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { processor, model } = pipe as { processor: any; model: any }
        const inputs = await processor([{ role: '<|User|>', content: String(prompt) }], { chat_template: 'text_to_image' })
        const n = processor.num_image_tokens
        // Progress per image token (the first put is the prompt), as hackbuild's imagegen counts it.
        let made = -1
        let sent = 0
        const streamer = {
          put: () => {
            const pct = Math.floor((100 * ++made) / n)
            if (made > 0 && pct > sent) {
              sent = pct
              respond({ type: 'progress', id: msg.id, progress: pct, status: 'generating' })
            }
          },
          end: () => {},
        }
        const [image] = await model.generate_images({ ...inputs, min_new_tokens: n, max_new_tokens: n, do_sample: true, streamer })
        const rgba = image.rgba()
        result = { width: rgba.width, height: rgba.height, data: rgba.data }
        break
      }

      case 'segment': {
        // args: image, points [{x,y,label}] in 0..1 image coords, reuseEmbedding (same image as last
        // time), key (the node's id: the one cached embedding is reused only by the node that made it)
        const [imageData, points, reuse, key] = msg.args as [
          { width: number; height: number; data: Uint8ClampedArray | number[] },
          Array<{ x: number; y: number; label?: number }>,
          boolean,
          string | undefined,
        ]
        const e = await samEmbedding(pipe, imageData, reuse, key)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const sam = pipe as { processor: any; model: any }
        const pts = points.length ? points : [{ x: 0.5, y: 0.5, label: 1 }]
        // Points in the encoded picture's pixels ([h, w]; a reused embedding may be of an earlier frame).
        const [eh, ew] = (e.inputs.original_sizes?.[0] ?? [imageData.height, imageData.width]) as number[]
        const prompt = await sam.processor(e.raw, {
          input_points: [[pts.map((p) => [p.x * ew, p.y * eh])]],
          input_labels: [[pts.map((p) => p.label ?? 1)]],
        })
        const out = await sam.model({ ...e.emb, input_points: prompt.input_points, input_labels: prompt.input_labels })
        const masks = await sam.processor.post_process_masks(out.pred_masks, e.inputs.original_sizes, e.inputs.reshaped_input_sizes)
        const m = masks[0]
        const [n, h, w] = m.dims.slice(-3) as [number, number, number]
        // The highest-scoring of SAM's candidate masks.
        let best = 0
        for (let k = 1; k < n; k++) if ((out.iou_scores.data[k] ?? 0) > (out.iou_scores.data[best] ?? 0)) best = k
        const data = new Uint8Array(w * h)
        for (let i = 0; i < w * h; i++) data[i] = m.data[best * w * h + i] ? 255 : 0
        result = { width: w, height: h, data, score: Number(out.iou_scores.data[best] ?? 0) }
        break
      }

      case 'segmentEverything': {
        // args: image, options, reuseEmbedding, key (as 'segment'). A grid of point prompts on one
        // embedding, decoded 32 at a time; the masks are filtered and painted into a label map.
        const [imageData, opts, reuse, key] = msg.args as [
          { width: number; height: number; data: Uint8ClampedArray | number[] },
          { perSide: number; minScore: number; minArea: number; maxSegments: number },
          boolean,
          string | undefined,
        ]
        const e = await samEmbedding(pipe, imageData, reuse, key)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const sam = pipe as { processor: any; model: any }
        // The picture that was encoded (a reused embedding may be of an earlier frame), [h, w].
        const [H, W] = (e.inputs.original_sizes?.[0] ?? [imageData.height, imageData.width]) as number[]
        const pts = gridPoints(Math.min(16, Math.max(2, opts.perSide)))
        const cands: SegmentCandidate[] = []
        for (let at = 0; at < pts.length; at += 32) {
          const chunk = pts.slice(at, at + 32)
          // [batch 1, one prompt per point, one point each, xy]; labels default to 1 (foreground).
          const input_points = sam.processor.reshape_input_points([chunk.map((p) => [[p.x * W, p.y * H]])], e.inputs.original_sizes, e.inputs.reshaped_input_sizes)
          const out = await sam.model({ ...e.emb, input_points })
          const masks = out.pred_masks.data as Float32Array // [1, P, 3, LOW, LOW]
          const iou = out.iou_scores.data as Float32Array // [1, P, 3]
          for (let p = 0; p < chunk.length; p++) {
            let best = 0
            for (let k = 1; k < 3; k++) if (iou[p * 3 + k] > iou[p * 3 + best]) best = k
            if (!(iou[p * 3 + best] >= opts.minScore)) continue // not kept anyway: don't copy its 256 KB
            const from = (p * 3 + best) * LOW * LOW
            cands.push({ logits: masks.slice(from, from + LOW * LOW), score: Number(iou[p * 3 + best]) })
          }
        }
        const [rh, rw] = (e.inputs.reshaped_input_sizes?.[0] ?? []) as number[]
        const v = rh && rw ? { w: Math.min(LOW, Math.round(rw / 4)), h: Math.min(LOW, Math.round(rh / 4)) } : validRegion(W, H)
        const kept = pickSegments(cands, v.w, v.h, opts)
        const size = labelSize(W, H)
        const painted = paintLabels(kept, v.w, v.h, size.w, size.h)
        result = {
          width: size.w,
          height: size.h,
          labels: painted.labels,
          masks: painted.masks,
          segments: kept.map((s) => ({
            // SlimSAM's predicted IoU can come out a little over 1: a score is 0–1.
            score: Math.min(1, s.score),
            area: s.count / (v.w * v.h),
            box: [s.box[0] / v.w, s.box[1] / v.h, (s.box[2] + 1) / v.w, (s.box[3] + 1) / v.h],
          })),
        }
        break
      }

      case 'captionImage': {
        const [imageData] = msg.args as [{ width: number; height: number; data: Uint8ClampedArray | number[] }]
        const reconstructed = new ImageData(
          toPixels(imageData.data),
          imageData.width,
          imageData.height
        )
        if (pipe?.vlm) {
          result = await vlmGenerate(pipe, imageData, 'Describe this image in one short sentence.', 48)
          break
        }
        const canvas = new OffscreenCanvas(reconstructed.width, reconstructed.height)
        const ctx = canvas.getContext('2d')!
        ctx.putImageData(reconstructed, 0, 0)
        const output = await pipe(canvas)
        const res = Array.isArray(output) ? output[0] : output
        result = res?.generated_text ?? ''
        break
      }

      case 'visionAction': {
        // Vision-language-action (VLM-as-policy): image + instruction -> action text.
        const [imageData, instruction, maxNewTokens] = msg.args as [
          { width: number; height: number; data: Uint8ClampedArray | number[] },
          string,
          number,
        ]
        result = await vlmGenerate(pipe, imageData, instruction || 'What action should be taken?', maxNewTokens)
        break
      }

      case 'transcribe': {
        const [audioInput] = msg.args as [number[] | string]
        // Reconstruct Float32Array from serialized array (postMessage converts typed arrays to regular arrays)
        const audio = Array.isArray(audioInput) ? new Float32Array(audioInput) : audioInput
        const output = await pipe(audio)
        result = output?.text ?? ''
        break
      }

      default:
        throw new Error(`Unknown inference method: ${msg.method}`)
    }

    respond({ type: 'result', id: msg.id, success: true, data: result })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[AI Worker] Inference error: ${message}`)
    respond({ type: 'result', id: msg.id, success: false, error: message })
  }
}

// Release a cached pipeline/model. Vision-language entries are a { processor,
// model, vlm: true } wrapper with no top-level dispose(), so dispose the model
// (and processor) directly — otherwise the GPU/WASM model leaks on unload.
/** Run a vision-language model on an image and an instruction; returns only the generated text. */
async function vlmGenerate(
  pipe: unknown,
  imageData: { width: number; height: number; data: Uint8ClampedArray | number[] },
  instruction: string,
  maxNewTokens: number,
): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { processor, model, modelId, janusVlm } = pipe as { processor: any; model: any; modelId?: string; janusVlm?: boolean }
  let image = new RawImage(toPixels(imageData.data), imageData.width, imageData.height, 4).rgb()
  // Qwen 3.5 counts image tokens by area (a 12 MP photo is ~11.8k): 768 px on the long side first,
  // as hackbuild's vision records do (quirk maxImageSide).
  const long = Math.max(image.width, image.height)
  if (/qwen3\.5/i.test(modelId ?? '') && long > 768) {
    const k = 768 / long
    image = await image.resize(Math.round(image.width * k), Math.round(image.height * k))
  }
  if (janusVlm) {
    // Janus-Pro's chat format (its model card): the image placeholder, then the question.
    const inputs = await processor([{ role: '<|User|>', content: `<image_placeholder>\n${String(instruction)}`, images: [image] }])
    const ids = await model.generate({ ...inputs, max_new_tokens: Math.max(1, Math.min(512, Math.floor(maxNewTokens || 96))), do_sample: false })
    const start = inputs.input_ids.dims.at(-1)
    return (processor.batch_decode(ids.slice(null, [start, null]), { skip_special_tokens: true })[0] ?? '').trim()
  }
  const messages = [{ role: 'user', content: [{ type: 'image' }, { type: 'text', text: String(instruction) }] }]
  const prompt = processor.apply_chat_template(messages, { add_generation_prompt: true })
  // Quirks measured by hackbuild (vision/records.ts): LFM2-VL's processor wants images first
  // (text first throws "undefined is not iterable"); SmolVLM repeats itself without a penalty.
  const lfm = /lfm2-vl/i.test(modelId ?? '')
  const inputs = lfm ? await processor([image], prompt) : await processor(prompt, [image])
  const { sequences } = await model.generate({
    ...inputs,
    max_new_tokens: Math.max(1, Math.min(512, Math.floor(maxNewTokens || 64))),
    do_sample: false,
    ...(/smolvlm/i.test(modelId ?? '') ? { repetition_penalty: 1.3 } : {}),
    return_dict_in_generate: true,
  })
  // Drop the prompt tokens; decode only what the model generated.
  const promptLen = inputs.input_ids.dims.at(-1)
  const trimmed = sequences.slice(null, [promptLen, null])
  const decoded = processor.batch_decode(trimmed, { skip_special_tokens: true })
  return (decoded[0] ?? '').trim()
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function disposePipe(pipe: any): void {
  if (!pipe) return
  if (pipe.vlm || pipe.sam || pipe.janus) {
    if (typeof pipe.model?.dispose === 'function') pipe.model.dispose()
    if (typeof pipe.processor?.dispose === 'function') pipe.processor.dispose()
  } else if (typeof pipe.dispose === 'function') {
    pipe.dispose()
  }
}

// Handle model unload
function handleUnload(msg: UnloadModelMessage): void {
  const key = getCacheKey(msg.task, msg.model)
  const pipe = pipelines.get(key)
  const users = vlmUsers.get(key)
  users?.delete(msg.task)

  // A VLM still used by its other task stays loaded.
  if (pipe && !(users && users.size > 0)) {
    disposePipe(pipe)
    pipelines.delete(key)
    vlmUsers.delete(key)
    usedByKey.delete(key)
  }

  // YOLO sessions are keyed by model URL (msg.model carries it), not the
  // task:model pair, so release them on the side.
  const yolo = yoloSessions.get(msg.model)
  if (yolo) {
    void releaseYoloSession(yolo)
    yoloSessions.delete(msg.model)
  }

  respond({ type: 'result', id: msg.id, success: true })
}

// Handle model check
function handleCheck(msg: CheckModelMessage): void {
  const key = getCacheKey(msg.task, msg.model)
  const loaded = pipelines.has(key)
  respond({ type: 'checkResult', id: msg.id, loaded })
}

// Handle dispose all
function handleDispose(msg: DisposeMessage): void {
  for (const [, pipe] of pipelines) {
    disposePipe(pipe)
  }
  pipelines.clear()
  releaseAllYoloSessions()
  vadPool.releaseAll()
  respond({ type: 'result', id: msg.id, success: true })
}

// Handle cache setting change
function handleSetCache(msg: SetCacheMessage): void {
  env.useBrowserCache = msg.enabled
  env.useCustomCache = msg.enabled && !!env.customCache
}

// Handle cache clear
async function handleClearCache(msg: ClearCacheMessage): Promise<void> {
  // Dispose all loaded models first
  for (const [, pipe] of pipelines) {
    disposePipe(pipe)
  }
  pipelines.clear()
  releaseAllYoloSessions()
  vadPool.releaseAll()

  // Try to clear the cache using transformers.js cache API if available
  try {
    // Clear caches via Cache API (where transformers.js stores files)
    const cacheNames = await caches.keys()
    for (const name of cacheNames) {
      if (name.includes('transformers') || name.includes('onnx') || name.includes('huggingface')) {
        await caches.delete(name)
      }
    }
  } catch (error) {
    console.warn('[AI Worker] Could not clear Cache API:', error)
  }
  try {
    const store = await weightStore()
    for (const key of (await store?.keys()) ?? []) await store?.evict(key)
  } catch (error) {
    console.warn('[AI Worker] Could not clear the weight store:', error)
  }

  respond({ type: 'result', id: msg.id, success: true })
}

// Message handler
self.onmessage = async (event: MessageEvent<WorkerMessage>) => {
  const msg = event.data

  switch (msg.type) {
    case 'load':
      await handleLoad(msg)
      break
    case 'infer':
      await handleInfer(msg)
      break
    case 'unload':
      handleUnload(msg)
      break
    case 'check':
      handleCheck(msg)
      break
    case 'dispose':
      handleDispose(msg)
      break
    case 'setCache':
      handleSetCache(msg)
      break
    case 'clearCache':
      await handleClearCache(msg)
      break
    default:
      console.warn('[AI Worker] Unknown message type:', msg)
  }
}

// Signal ready
console.log('[AI Worker] Ready')
