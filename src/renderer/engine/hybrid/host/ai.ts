/**
 * The AI service for the Rust nodes (services/ai/AIInference.ts): the worker's models, loaded by
 * the person, run by ticket. A picture goes from the page to the worker as it is; the nodes only
 * name it.
 */
import { convertToImageData } from '@/services/visual/imageData'
import { aiInference as ai } from '@/services/ai/AIInference'
import { clearModelNeed, reportModelNeed } from '@/services/ai/modelNeeds'
import { Tickets } from './tickets'

/** What a run came to, and when it landed (`performance.now()` and `Date.now()`): between frames. */
type Answer = ({ value: unknown } | { failed: string }) & { landed: number; on: number }
type Report = (percent: number) => void
/** The worker's `method` with the arguments the Rust nodes give it, for a model ('': the task's own). */
type Method = (args: unknown[], model: string | undefined, report: Report) => Promise<unknown>

/** What a segment ask finds: the thing under a point, or everything. */
type Wanted = { points: Array<{ x: number; y: number; label: number }> } | { perSide: number; minScore: number; minArea: number; maxSegments: number }

/** A picture as a node names it: pixels it read, or a texture to read. */
function pictureOf(image: unknown): ImageData {
  const pixels = convertToImageData(image)
  if (!pixels) throw new Error("Couldn't read the image")
  return pixels
}

const picture = (arg: unknown): ImageData => pictureOf((arg as { image: unknown }).image)

const METHODS: Record<string, Method> = {
  analyzeSentiment: ([text], model) => ai.analyzeSentiment(text as string, model),
  generateText: ([prompt, options], model) => ai.generateText(prompt as string, options as Parameters<typeof ai.generateText>[1], model),
  text2text: ([input, options], model) => ai.text2text(input as string, options as Parameters<typeof ai.text2text>[1], model),
  extractFeatures: ([text], model) => ai.extractFeatures(text as string, model),
  classifyImage: ([image, topK], model) => ai.classifyImage(picture(image), topK as number, model),
  captionImage: ([image], model) => ai.captionImage(picture(image), model),
  visionAction: ([image, instruction, maxNewTokens], modelId) => ai.visionAction(picture(image), instruction as string, { modelId, maxNewTokens: maxNewTokens as number }),
  generateImage: ([prompt], model, report) => ai.generateImage(prompt as string, model, report),
}

/** The worker's bytes as the Rust nodes take them (a clamped array is a page object to them). */
function plain(value: unknown): unknown {
  const data = (value as { data?: unknown } | null)?.data
  if (!(data instanceof Uint8ClampedArray)) return value
  return { ...(value as object), data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }
}

export class AiHost {
  private readonly answers = new Tickets<Answer>()
  /** What each run last reported, until its node looks. */
  private readonly reports = new Map<number, number>()
  /** What the detections' downloads reported since the nodes last looked. */
  private detecting: Array<[ticket: number, percent: number]> = []
  private readonly aborts = new Map<number, AbortController>()
  /** When the answer last taken landed. */
  private landed: { landed: number; on: number } | undefined

  private run(work: (report: Report) => Promise<unknown>, onReport = (ticket: number, percent: number): void => void this.reports.set(ticket, percent)): number {
    let ticket = 0
    const answer = (async (): Promise<Answer> => {
      try {
        const value = plain(await work((percent) => onReport(ticket, percent)))
        return { value, landed: performance.now(), on: Date.now() }
      } catch (e) {
        return { failed: e instanceof Error ? e.message : String(e), landed: performance.now(), on: Date.now() }
      } finally {
        this.reports.delete(ticket)
        this.aborts.delete(ticket)
      }
    })()
    ticket = this.answers.start(answer)
    return ticket
  }

  take(ticket: number): Answer | undefined {
    const answer = this.answers.take(ticket)
    if (answer) this.landed = answer
    return answer
  }

  /** When the answer just taken landed: a node times its run by it, not by the frame it looks in. */
  takenLanded(): number | undefined {
    return this.landed?.landed
  }

  /** The same moment by the calendar (a file named by it). */
  takenOn(): number | undefined {
    return this.landed?.on
  }

  takeReport(ticket: number): number | undefined {
    const percent = this.reports.get(ticket)
    this.reports.delete(ticket)
    return percent
  }

  // Models.

  /** `loaded`, `loading`, or `absent`. */
  model(task: string, model: string): string {
    if (ai.isModelLoaded(task, model || undefined)) return 'loaded'
    return ai.getModelInfo(task, model || undefined)?.state === 'loading' ? 'loading' : 'absent'
  }

  modelProgress(task: string, model: string): number {
    return ai.getModelInfo(task, model || undefined)?.progress ?? 0
  }

  needs(node: string, task: string, model: string): void {
    reportModelNeed(node, task, model || undefined)
  }

  needsNothing(node: string): void {
    clearModelNeed(node)
  }

  // Runs.

  infer(method: string, args: unknown[], model: string): number {
    return this.run((report) => {
      const run = METHODS[method]
      if (!run) throw new Error(`the AI service has no ${method}`)
      return run(args, model || undefined, report)
    })
  }

  depth(image: unknown, model: string): number {
    return this.run(() => ai.estimateDepth(pictureOf(image), model || undefined))
  }

  /** `model` as the node's control has it: a YOLO model's URL, or one of the service's. */
  detect(yolo: boolean, image: unknown, model: unknown, threshold: number, iou: number): number {
    return this.run(
      (report) => {
        const pixels = pictureOf(image)
        return yolo ? ai.detectYolo(pixels, model as string, threshold, iou, report) : ai.detectObjects(pixels, threshold, (model as string) || undefined)
      },
      (ticket, percent) => void this.detecting.push([ticket, percent]),
    )
  }

  takeDetecting(): Array<[number, number]> {
    const reported = this.detecting
    this.detecting = []
    return reported
  }

  segment(image: unknown, wanted: Wanted, modelId: string, reuseEmbedding: boolean, key: string): number {
    return this.run(() => {
      const pixels = pictureOf(image)
      const options = { modelId: modelId || undefined, reuseEmbedding, key }
      return 'points' in wanted ? ai.segment(pixels, wanted.points, options) : ai.segmentEverything(pixels, { ...wanted, ...options })
    })
  }

  transcribe(audio: Float32Array, model: string): number {
    return this.run(() => ai.transcribe(audio, model || undefined))
  }

  audioToMidi(mono: Float32Array, options: unknown): number {
    return this.run((report) => ai.audioToMidi(mono, options as Parameters<typeof ai.audioToMidi>[1], report))
  }

  separateStems(left: Float32Array, right: Float32Array, quality: string): number {
    const abort = new AbortController()
    const ticket = this.run((report) => ai.separateStems(left, right, quality as 'fast' | 'best', report, abort.signal))
    this.aborts.set(ticket, abort)
    return ticket
  }

  cloneVoice(mono: Float32Array<ArrayBuffer>): number {
    return this.run((report) => ai.cloneVoice(mono, report))
  }

  cancel(ticket: number): void {
    this.aborts.get(ticket)?.abort()
    this.answers.drop(ticket)
  }

  // Voice detection.

  vad(key: string, frames: Float32Array): number {
    return this.run(() => ai.vadProbs(key, frames))
  }

  vadRelease(key: string): void {
    ai.releaseVad(key)
  }
}
