/**
 * The AI service (services/ai/AIInference.ts) for the recorders, for what the ported AI nodes ask
 * of it: whether a model is loaded (`isModelLoaded`, `getModelInfo`) and a depth estimate
 * (`estimateDepth`). The rest is the app's.
 *
 * No model is loaded unless a story says (`{ aiModel: [task, model, state] }`: `loaded`,
 * `loading`, or null for neither; '' is the task's default model), as a page that hasn't loaded
 * one has none: the nodes ask the person to load it rather than load it themselves.
 *
 * A depth estimate is of the texture the node read back, which carries no pixels here
 * (tests/helpers/fakeCanvas.ts): the model gets noise instead, xorshift32 seeded with the texture,
 * the size read and the request's number in the case (`readNoise`), and answers each pixel's luma
 * (Rec. 601, rounded) as its depth, at the image's size, as Depth Anything's pipeline answers one.
 * The native replay makes the same. Each request is logged with what was asked and the FNV-1a of
 * the answer's bytes (`['aiDepth', n, model, texture, w, h, hash]`), or the error a story gives
 * (`{ aiDepthFail }`), and the answer lands before the next frame (`land`, which the recorder calls
 * as each frame begins), as the worker's message does, after the frame that asked, or the n-th
 * frame on after a story's `{ aiLandFrames: n }`.
 *
 * A detection (`detectYolo`, which downloads its model as it goes, and `detectObjects`, of a
 * loaded model) answers what a story says (`{ aiDetections }`) or boxes made of noise seeded the
 * same way (`fakeDetections`), which the native replay makes too, or the error a story gives
 * (`{ aiDetectFail }`). Each is logged with what was asked and the answer
 * (`['aiDetect', n, kind, model, threshold, iou, texture, w, h, answer]`, iou null for the
 * transformers one) and lands as an estimate does. A story's `{ aiProgress: pct }` is the YOLO
 * model's download reporting to the newest detection's callback, then (or, once a picture is
 * asked, `generateImage`'s progress, to its callback).
 *
 * A model's inference by its worker method (`analyzeSentiment`, `generateText`, `extractFeatures`,
 * `text2text`, `classifyImage`, `visionAction`, `captionImage`, `generateImage`, `segment` and
 * `segmentEverything` (their picture logged by size and hash), `transcribe`, `audioToMidi`,
 * `separateStems` and `cloneVoice` (their samples logged by count and hash), whose picture is logged by its texture and size) answers what a
 * story says (`{ aiAnswer }`, kept for the requests after it) or fails as it says
 * (`{ aiInferFail }`); a story that asks one without either is wrong. Each is logged with what was
 * asked and the answer (`['aiInfer', n, task, model, method, args, answer]`) and lands as an
 * estimate does.
 *
 * The service lives for the case, as the app's does for the session: Stop and Play don't unload
 * a model.
 */
import type { NetCall } from './vectorFormat'
import { bytesHash, readNoise } from './hashes'
import { TASK_CATALOG } from '@/services/ai/models/transformers/taskCatalog'

const HANDLE = Symbol.for('latch.handle')

export type ModelState = 'loaded' | 'loading'
export type DepthMap = { width: number; height: number; channels: number; data: number[] }

/** `getDefaultModel(task)` with nothing picked: the catalog's default. */
export function defaultModel(task: string): string {
  return TASK_CATALOG.find((m) => m.task === task)?.defaultModel ?? ''
}

/** A read-back picture as an inference logs it: the texture it holds (or its read), and size. */
/** Samples as a call logs them: how many, and their bytes' hash. */
function soundArg(audio: Float32Array): { samples: number; hash: string } {
  return { samples: audio.length, hash: bytesHash(new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength)) }
}

/**
 * Silero's speech probability of a 512-sample frame, as the fake's model hears it: its RMS
 * (summed in doubles, in order) times 4, at most 1. A sawtooth is speech, silence isn't.
 */
export function fakeSileroProb(frame: Float32Array): number {
  let s = 0
  for (const v of frame) s += v * v
  return Math.min(1, Math.sqrt(s / frame.length) * 4)
}

/** A picture whose pixels are sent as a call logs it: its size, and its bytes' hash. */
function pixelsArg(image: ImageData): { pixels: string; width: number; height: number } {
  return { pixels: bytesHash(new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength)), width: image.width, height: image.height }
}

function pictureArg(image: ImageData): { image: string; width: number; height: number } {
  return { image: imageSource(image), width: image.width, height: image.height }
}

/** The texture a read-back `ImageData` holds (`image-data-<k>-of#texture#<name>`), or its read. */
export function imageSource(image: unknown): string {
  const tag = (image as Record<symbol, unknown> | null)?.[HANDLE]
  if (typeof tag !== 'string') throw new Error('fakeAi: an image that is not a readback')
  const of = tag.indexOf('-of#')
  return of < 0 ? tag : tag.slice(of + 4)
}

/** The fake model's depth of `source`'s noise: each pixel's Rec. 601 luma, rounded. */
export function fakeDepth(source: string, width: number, height: number, n: number): number[] {
  const noise = readNoise(`${source}@${width}x${height}#depth${n}`, width * height * 4)
  const out = new Array<number>(width * height)
  for (let i = 0; i < width * height; i++) {
    out[i] = Math.round(0.299 * noise[i * 4] + 0.587 * noise[i * 4 + 1] + 0.114 * noise[i * 4 + 2])
  }
  return out
}

export type FakeDetection = { label: unknown; score?: unknown; box: Record<string, unknown> }

/** The labels noise picks from: COCO's (person twice, so a box finds its last place) and one that isn't. */
export const NOISE_LABELS = ['person', 'cup', 'person', 'cat', 'bottle', 'not-coco']

/** The fake model's boxes in `source`'s noise: up to three, each a label, a score and a box. */
export function fakeDetections(source: string, width: number, height: number, n: number): FakeDetection[] {
  const b = readNoise(`${source}@${width}x${height}#detect${n}`, 32)
  const out: FakeDetection[] = []
  for (let i = 0; i < b[0] % 4; i++) {
    const o = 1 + i * 6
    const xmin = (b[o + 2] / 255) * width * 0.8
    const ymin = (b[o + 3] / 255) * height * 0.8
    out.push({
      label: NOISE_LABELS[b[o] % NOISE_LABELS.length],
      score: Math.round((0.3 + (b[o + 1] / 255) * 0.7) * 1e4) / 1e4,
      box: { xmin, ymin, xmax: xmin + (0.05 + (b[o + 4] / 255) * 0.5) * width, ymax: ymin + (0.05 + (b[o + 5] / 255) * 0.5) * height },
    })
  }
  return out
}

export class FakeAi {
  private models = new Map<string, ModelState>()
  /** A story's: depth estimates fail with this message from now on (null: they work). */
  depthFail: string | null = null
  /** Requests made in the case. */
  private requests = 0
  /** A story's: what detections answer from now on (null: noise). */
  detections: FakeDetection[] | null = null
  /** A story's: detections fail with this message from now on (null: they work). */
  detectFail: string | null = null
  /** A story's: what inferences answer from now on (undefined: none given). */
  inferAnswer: unknown = undefined
  /** A story's: inferences fail with this message from now on (null: they answer). */
  inferFail: string | null = null
  /** The newest progress callback: a YOLO detection's, a picture's (`generateImage`) or a recording's (`audioToMidi`, `separateStems`, `cloneVoice`). */
  private onProgress: ((percent: number) => void) | null = null
  /** A story's: Silero fails with this message from now on (null: it answers). */
  vadFail: string | null = null
  /** Voice detection streams by key, in the order first heard of in the case: the key's text is a
   *  page-wide counter's, which a recorder run doesn't restart. */
  private streams: string[] = []
  /** A story's: how many frames on an answer lands (1: before the next). */
  landFrames = 1
  /** Answers waiting to land, in the order asked, each with the frames left. */
  private queued: Array<{ frames: number; settle: () => void }> = []

  constructor(private readonly log: (call: NetCall) => void) {}

  reset(): void {
    this.models.clear()
    this.depthFail = null
    this.detections = null
    this.detectFail = null
    this.inferAnswer = undefined
    this.inferFail = null
    this.vadFail = null
    this.streams = []
    this.onProgress = null
    this.requests = 0
    this.landFrames = 1
    this.queued = []
  }

  /** A story's: `task`'s `model` ('' its default) loaded, loading, or neither (null). */
  setModel(task: string, model: string, state: ModelState | null): void {
    const key = `${task}:${model || defaultModel(task)}`
    if (state) this.models.set(key, state)
    else this.models.delete(key)
  }

  /** Whether answers wait to land. */
  get waiting(): boolean {
    return this.queued.length > 0
  }

  /** A frame begins: the answers due by now landed, in the order asked. How many. */
  land(): number {
    for (const q of this.queued) q.frames--
    const due = this.queued.filter((q) => q.frames <= 0)
    this.queued = this.queued.filter((q) => q.frames > 0)
    for (const q of due) q.settle()
    return due.length
  }

  isModelLoaded(task: string, modelId?: string): boolean {
    return this.models.get(`${task}:${modelId || defaultModel(task)}`) === 'loaded'
  }

  getModelInfo(task: string, modelId?: string): { state: ModelState } | undefined {
    const state = this.models.get(`${task}:${modelId || defaultModel(task)}`)
    return state ? { state } : undefined
  }

  async estimateDepth(image: ImageData, modelId?: string): Promise<DepthMap> {
    const model = modelId || defaultModel('depth-estimation')
    if (!this.isModelLoaded('depth-estimation', model)) throw new Error('fakeAi: a depth estimate of a model not loaded (the service would load it)')
    const n = ++this.requests
    const source = imageSource(image)
    const { width, height } = image
    if (this.depthFail !== null) {
      const message = this.depthFail
      this.log(['aiDepth', n, model, source, width, height, { error: message }])
      return this.later(() => {
        throw new Error(message)
      })
    }
    const data = fakeDepth(source, width, height, n)
    this.log(['aiDepth', n, model, source, width, height, bytesHash(Uint8Array.from(data))])
    return this.later(() => ({ width, height, channels: 1, data }))
  }

  async detectYolo(image: ImageData, modelUrl: string, threshold = 0.25, iou = 0.45, onProgress?: (percent: number) => void): Promise<FakeDetection[]> {
    this.onProgress = onProgress ?? null
    return this.detect(image, 'yolo', modelUrl, threshold, iou)
  }

  async detectObjects(image: ImageData, threshold = 0.5, modelId?: string): Promise<FakeDetection[]> {
    const model = modelId || defaultModel('object-detection')
    if (!this.isModelLoaded('object-detection', model)) throw new Error('fakeAi: a detection of a model not loaded (the service would load it)')
    return this.detect(image, 'objects', model, threshold, null)
  }

  async analyzeSentiment(text: string, modelId?: string): Promise<Array<{ label: string; score: number }>> {
    return this.infer('sentiment-analysis', modelId, 'analyzeSentiment', [text])
  }

  async generateText(prompt: string, options?: { maxLength?: number; temperature?: number }, modelId?: string): Promise<string> {
    return this.infer('text-generation', modelId, 'generateText', [prompt, options])
  }

  async extractFeatures(text: string, modelId?: string): Promise<number[]> {
    return this.infer('feature-extraction', modelId, 'extractFeatures', [text])
  }

  async text2text(input: string, options?: { maxLength?: number }, modelId?: string): Promise<string> {
    return this.infer('text2text-generation', modelId, 'text2text', [input, options])
  }

  async classifyImage(image: ImageData, topK = 5, modelId?: string): Promise<Array<{ label: string; score: number }>> {
    return this.infer('image-classification', modelId, 'classifyImage', [pictureArg(image), topK])
  }

  async visionAction(image: ImageData, instruction: string, options?: { modelId?: string; maxNewTokens?: number }): Promise<string> {
    return this.infer('image-text-to-text', options?.modelId, 'visionAction', [pictureArg(image), instruction, options?.maxNewTokens ?? 64])
  }

  async captionImage(image: ImageData, modelId?: string): Promise<string> {
    return this.infer('image-to-text', modelId, 'captionImage', [pictureArg(image)])
  }

  async transcribe(audio: Float32Array, modelId?: string): Promise<string> {
    return this.infer('automatic-speech-recognition', modelId, 'transcribe', [soundArg(audio)])
  }

  /**
   * Segment Anything's mask of the object under `points`: the picture (a copy of a read-back's
   * pixels) logged by its size and its bytes' hash.
   */
  async segment(image: ImageData, points: Array<{ x: number; y: number; label?: number }>, options: { modelId?: string; reuseEmbedding?: boolean; key?: string } = {}): Promise<unknown> {
    return this.infer('mask-generation', options.modelId, 'segment', [pixelsArg(image), points, !!options.reuseEmbedding, options.key])
  }

  /** Segment Everything's segments of the picture (a copy of a read-back's pixels), logged as `segment`'s. */
  async segmentEverything(image: ImageData, options: { perSide: number; minScore: number; minArea: number; maxSegments: number; modelId?: string; reuseEmbedding?: boolean; key?: string }): Promise<unknown> {
    const { perSide, minScore, minArea, maxSegments } = options
    return this.infer('mask-generation', options.modelId, 'segmentEverything', [pixelsArg(image), { perSide, minScore, minArea, maxSegments }, !!options.reuseEmbedding, options.key])
  }

  /**
   * Audio to MIDI's notes (Basic Pitch): the samples logged by count and hash, with what was
   * asked; a story's `aiProgress` reports to it while it's the newest. The worker loads its model
   * itself, so none need be loaded; the answer's `.mid` (the story's bytes) comes as bytes.
   */
  async audioToMidi(mono: Float32Array, opts: { detail: string; melody: boolean; drums: boolean; tempo: number }, onProgress?: (percent: number) => void): Promise<unknown> {
    this.onProgress = onProgress ?? null
    const answer = await this.infer<Record<string, unknown>>('audio-to-midi', 'basic-pitch', 'audioToMidi', [soundArg(mono), opts], false)
    return Array.isArray(answer.midi) ? { ...answer, midi: new Uint8Array(answer.midi as number[]) } : answer
  }

  /**
   * Split Stems' four stems (htdemucs): each channel of the song logged by count and hash, with the
   * quality (the token the service makes for cancelling is its own, not logged); a story's
   * `aiProgress` reports to it while it's the newest. Aborting it logs the cancel the service
   * sends (`['aiCancel', n]`); its answer still lands, as the worker's does. The worker loads its
   * model itself; the story's stems (arrays of numbers) come as `Float32Array`s.
   */
  async separateStems(left: Float32Array, right: Float32Array, quality: 'fast' | 'best', onProgress?: (percent: number) => void, signal?: AbortSignal): Promise<Float32Array[][]> {
    this.onProgress = onProgress ?? null
    const n = this.requests + 1
    signal?.addEventListener('abort', () => this.log(['aiCancel', n]), { once: true })
    const stems = await this.infer<number[][][]>('stems', `htdemucs-${quality}`, 'separateStems', [soundArg(left), soundArg(right), quality], false)
    return stems.map((stem) => stem.map((ch) => new Float32Array(ch)))
  }

  /** Clone Voice's numbers (ZONOS3 Mini's speaker encoder): as `audioToMidi`, the story's to give. */
  async cloneVoice(mono: Float32Array, onProgress?: (percent: number) => void): Promise<number[]> {
    this.onProgress = onProgress ?? null
    return this.infer('voice', 'zonos3-mini', 'cloneVoice', [soundArg(mono)], false)
  }

  /** Text to Image's picture: a story's `aiProgress` reports to it while it's the newest. */
  async generateImage(prompt: string, modelId?: string, onProgress?: (percent: number) => void): Promise<{ width: number; height: number; data: number[] }> {
    this.onProgress = onProgress ?? null
    return this.infer('text-to-image', modelId, 'generateImage', [prompt])
  }

  private stream(key: string): number {
    if (!this.streams.includes(key)) this.streams.push(key)
    return this.streams.indexOf(key)
  }

  /** Silero on `frames` (512 samples each) for stream `key`: {@link fakeSileroProb} of each. */
  vadProbs(key: string, frames: Float32Array): Promise<number[]> {
    const n = ++this.requests
    const count = frames.length / 512
    const args = [this.stream(key), soundArg(frames)]
    if (this.vadFail !== null) {
      const message = this.vadFail
      this.log(['aiVad', n, ...args, { error: message }] as NetCall)
      return this.later(() => {
        throw new Error(message)
      })
    }
    const probs = Array.from({ length: count }, (_, i) => fakeSileroProb(frames.subarray(i * 512, (i + 1) * 512)))
    this.log(['aiVad', n, ...args, probs] as NetCall)
    return this.later(() => probs)
  }

  /** Silero's state for stream `key` freed. */
  releaseVad(key: string): void {
    this.log(['aiVadRelease', this.stream(key)])
  }

  /** `sendToWorker({ type: 'infer', task, model, method, args })` of a loaded model. */
  private infer<T>(task: string, modelId: string | undefined, method: string, args: unknown[], needsModel = true): Promise<T> {
    const model = modelId || defaultModel(task)
    if (needsModel && !this.isModelLoaded(task, model)) throw new Error(`fakeAi: ${method} of a model not loaded (the service would load it)`)
    const n = ++this.requests
    if (this.inferFail !== null) {
      const message = this.inferFail
      this.log(['aiInfer', n, task, model, method, args, { error: message }])
      return this.later(() => {
        throw new Error(message)
      })
    }
    if (this.inferAnswer === undefined) throw new Error(`story: ${method} asked with no aiAnswer`)
    // A copy each time: the node keeps what it got, as it keeps the worker's.
    const answer = JSON.parse(JSON.stringify(this.inferAnswer)) as T
    this.log(['aiInfer', n, task, model, method, args, answer])
    return this.later(() => answer)
  }

  /** A story's: progress told to the newest callback (a YOLO detection's download, or a picture's making). */
  progress(percent: number): void {
    if (!this.onProgress) throw new Error('story: aiProgress with no YOLO detection, picture or recording asked')
    this.onProgress(percent)
  }

  private detect(image: ImageData, kind: 'yolo' | 'objects', model: string, threshold: unknown, iou: unknown): Promise<FakeDetection[]> {
    const n = ++this.requests
    const source = imageSource(image)
    const { width, height } = image
    if (this.detectFail !== null) {
      const message = this.detectFail
      this.log(['aiDetect', n, kind, model, threshold, iou, source, width, height, { error: message }])
      return this.later(() => {
        throw new Error(message)
      })
    }
    // A copy each time: the node keeps the array it got, as it keeps the worker's.
    const answer = this.detections ? (JSON.parse(JSON.stringify(this.detections)) as FakeDetection[]) : fakeDetections(source, width, height, n)
    this.log(['aiDetect', n, kind, model, threshold, iou, source, width, height, answer])
    return this.later(() => answer)
  }

  /** A promise settled with `answer()` when the next frame begins. */
  private later<T>(answer: () => T): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queued.push({
        frames: this.landFrames,
        settle: () => {
          try {
            resolve(answer())
          } catch (e) {
            reject(e)
          }
        },
      })
    })
  }
}
