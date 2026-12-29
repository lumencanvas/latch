/**
 * The page's end of MediaPipe's worker (`mediapipe.worker.ts`). A look is asked for with the newest frame and
 * answered some milliseconds later, so what `look` gives at once is what the last one saw: a frame
 * or two behind the picture, while the page goes on drawing.
 */
import { WorkerFacade } from '@/services/worker/WorkerFacade'
import type { AudioClassificationResult, Looks, VisionTask } from './looks'
import type { Answer, Ask } from './protocol'

/** Most looks a second for several people: each costs far more than one for a single person. */
const GROUP_RATE = 15

/** One task's looks at one video. */
interface Eye {
  answer: Looks[VisionTask] | null
  looking: boolean
  /** The frame it last looked at (the video's `currentTime`): each is looked at once. */
  time?: number
  people?: number
  /** Not before this (`performance.now()`). */
  next: number
}

export class MediaPipeBesideThePage extends WorkerFacade {
  /** By video: two cameras' hands aren't each other's. */
  private readonly eyes = new Map<VisionTask, WeakMap<HTMLVideoElement, Eye>>()

  /** `lost`: the worker is gone, and everything it had loaded with it. */
  constructor(private readonly lost: () => void) {
    super()
  }

  /** Whether this browser can (Safari before 17 has no WebGL in a worker). */
  static possible(): boolean {
    return typeof Worker === 'function' && typeof OffscreenCanvas === 'function' && typeof createImageBitmap === 'function'
  }

  protected createWorker(): Worker {
    return new Worker(new URL('./mediapipe.worker.ts', import.meta.url), { type: 'module' })
  }

  protected get label(): string {
    return 'MediaPipe'
  }

  protected handleMessage(data: unknown): void {
    const said = data as Answer
    if ('failed' in said) this.fail(said.id, new Error(said.failed))
    else this.settle(said.id, said.value)
  }

  protected onWorkerError(error: unknown): void {
    super.onWorkerError(error)
    this.terminate()
    this.eyes.clear()
    this.lost()
  }

  private ask<T>(ask: Ask, transfer?: Transferable[]): Promise<T> {
    return this.request<T>(ask, { transfer })
  }

  load(task: VisionTask, people: number): Promise<void> {
    return this.ask({ type: 'load', task, people })
  }

  loadAudio(): Promise<void> {
    return this.ask({ type: 'loadAudio' })
  }

  classify(samples: Float32Array, rate: number): Promise<AudioClassificationResult | null> {
    return this.ask({ type: 'classify', samples, rate })
  }

  close(task: VisionTask | 'audio'): void {
    if (task !== 'audio') this.eyes.delete(task)
    this.notify({ type: 'close', task } satisfies Ask)
  }

  /** What `task` last saw; unless it's busy or has seen this frame, it now looks at it. */
  look<T extends VisionTask>(task: T, video: HTMLVideoElement, at: number, people: number): Looks[T] | null {
    let eyes = this.eyes.get(task)
    if (!eyes) this.eyes.set(task, (eyes = new WeakMap()))
    let eye = eyes.get(video)
    if (!eye) eyes.set(video, (eye = { answer: null, looking: false, next: 0 }))
    const seen = eye.people === people && eye.time !== undefined && eye.time === video.currentTime
    if (!eye.looking && !seen && performance.now() >= eye.next) void this.send(eye, task, video, at, people)
    return eye.answer as Looks[T] | null
  }

  private async send(eye: Eye, task: VisionTask, video: HTMLVideoElement, at: number, people: number): Promise<void> {
    const began = performance.now()
    Object.assign(eye, { looking: true, time: video.currentTime, people })
    try {
      const frame = await createImageBitmap(video)
      // Closed meanwhile: a task made since would be shown a frame from before it.
      if (this.eyes.get(task)?.get(video) !== eye) return frame.close()
      eye.answer = await this.ask<Looks[VisionTask] | null>({ type: 'look', task, frame, at, people }, [frame])
      // Several people: at most half the time, so the GPU has the other half to draw with.
      if (people > 1) eye.next = began + Math.max(1000 / GROUP_RATE, 2 * (performance.now() - began))
    } catch (error) {
      console.error(`[MediaPipe] ${task} detection error:`, error)
      eye.answer = null
    } finally {
      eye.looking = false
    }
  }
}
