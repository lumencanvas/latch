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
 * The service lives for the case, as the app's does for the session: Stop and Play don't unload
 * a model.
 */
import type { NetCall } from './vectorFormat'
import { bytesHash, readNoise } from './fakeGfx'
import { TASK_CATALOG } from '@/services/ai/models/transformers/taskCatalog'

const HANDLE = Symbol.for('latch.handle')

export type ModelState = 'loaded' | 'loading'
export type DepthMap = { width: number; height: number; channels: number; data: number[] }

/** `getDefaultModel(task)` with nothing picked: the catalog's default. */
export function defaultModel(task: string): string {
  return TASK_CATALOG.find((m) => m.task === task)?.defaultModel ?? ''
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

export class FakeAi {
  private models = new Map<string, ModelState>()
  /** A story's: depth estimates fail with this message from now on (null: they work). */
  depthFail: string | null = null
  /** Requests made in the case. */
  private requests = 0
  /** A story's: how many frames on an answer lands (1: before the next). */
  landFrames = 1
  /** Answers waiting to land, in the order asked, each with the frames left. */
  private queued: Array<{ frames: number; settle: () => void }> = []

  constructor(private readonly log: (call: NetCall) => void) {}

  reset(): void {
    this.models.clear()
    this.depthFail = null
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
