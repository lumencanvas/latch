/**
 * The OpenCV service (services/visual/OpenCVService.ts) for the recorders: the app's own worker on
 * the opencv.js it serves (tests/helpers/opencvWorker.ts) does each op, so a native replay is
 * checked against OpenCV itself.
 *
 * A load (`cvLoad`, logged) lands before the next frame too, failing as a story says
 * (`cvLoadFail`).
 * A frame sent to the worker is the texture the node read back, which carries no pixels here
 * (tests/helpers/fakeCanvas.ts): the worker gets noise instead, xorshift32 seeded with the
 * texture, the size read and the request's number in the case (`readNoise`), which the native
 * replay makes the same way. Each request is logged with what the worker answered (`cvProcess`:
 * the frame's size and the FNV-1a of its bytes, and the op's outputs; or the error), and the answer
 * lands before the next frame (`land`, which the recorder calls as each frame begins), as a
 * worker's message does, after the frame that asked. The frame comes back as an
 * `ImageData` holding `texture#cv/<n>`, so the canvas the node puts it on holds that, and its
 * texture is named for it (as a native host makes one texture of each answer).
 *
 * The service lives for the case, as the app's does for the session: Stop and Play don't load
 * opencv.js again.
 */
import type { NetCall } from './vectorFormat'
import { type CvWorker, openCvWorker } from './opencvWorker'
import { heldImageData } from './fakeCanvas'
import { bytesHash, readNoise } from './fakeGfx'

const HANDLE = Symbol.for('latch.handle')

/** What a worker result is, as the service resolves it. */
interface Result {
  imageData?: ImageData
  extra: Record<string, unknown>
}

export class FakeCv {
  private worker: CvWorker | null = null
  private ready = false
  private loadPromise: Promise<void> | null = null
  private loadError: string | null = null
  /** A story's: the next load fails with this message. */
  loadFail: string | null = null
  /** Requests made in the case. */
  private requests = 0
  /** Answers waiting to land, in the order asked. */
  private queued: Array<() => void> = []

  constructor(private readonly log: (call: NetCall) => void) {}

  /** The worker, loaded (a few seconds) before the cases run. */
  async prepare(): Promise<void> {
    this.worker = await openCvWorker()
  }

  reset(): void {
    this.ready = false
    this.loadPromise = null
    this.loadError = null
    this.loadFail = null
    this.requests = 0
    this.queued = []
    this.worker?.send({ type: 'disposeAll' })
  }

  /** The answers to what was asked before: settled now, in order. How many were waiting. */
  land(): number {
    const queued = this.queued
    this.queued = []
    for (const settle of queued) settle()
    return queued.length
  }

  /** A promise the next `land` settles with what `answer` gives (or throws). */
  private later<T>(answer: () => T): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queued.push(() => {
        try {
          resolve(answer())
        } catch (e) {
          reject(e as Error)
        }
      })
    })
  }

  isReady(): boolean {
    return this.ready
  }

  isLoading(): boolean {
    return this.loadPromise !== null && !this.ready && this.loadError === null
  }

  getLoadError(): string | null {
    return this.loadError
  }

  load(): Promise<void> {
    if (this.ready) return Promise.resolve()
    if (this.loadPromise) return this.loadPromise
    this.log(['cvLoad'])
    const fail = this.loadFail
    this.loadPromise = this.later(() => {
      if (fail !== null) {
        this.loadError = fail
        throw new Error(fail)
      }
      this.ready = true
    })
    return this.loadPromise
  }

  process(nodeId: string, op: string, params: Record<string, unknown>, imageData: ImageData): Promise<Result> {
    if (!this.worker) throw new Error('fakeCv: prepare() the worker before the cases')
    const n = ++this.requests
    const { width, height } = imageData
    // `image-data-<k>-of#texture#<name>`: the texture read back.
    const tag = (imageData as unknown as { [HANDLE]?: string })[HANDLE]
    const source = tag?.match(/^image-data-\d+-of#(.+)$/)?.[1]
    if (!source) throw new Error(`fakeCv: a frame not read back from a texture (${String(tag)})`)
    const data = new Uint8ClampedArray(readNoise(`${source}@${width}x${height}#cv${n}`, width * height * 4))
    const [reply] = this.worker.send({ type: 'process', id: n, nodeId, op, params, width, height, data })
    const r = reply as { ok: boolean; width: number; height: number; data: Uint8ClampedArray; extra?: Record<string, unknown>; error?: string }
    const frame: [string, number, number] = [source, width, height]
    if (!r.ok) {
      this.log(['cvProcess', n, nodeId, op, params, frame, { error: r.error ?? 'OpenCV op failed' }])
      return this.later(() => {
        throw new Error(r.error || 'OpenCV op failed')
      })
    }
    const extra = r.extra ?? {}
    this.log(['cvProcess', n, nodeId, op, params, frame, { width: r.width, height: r.height, hash: bytesHash(new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength)), extra }])
    const held = { [HANDLE]: `texture#cv/${n}` }
    return this.later(() => ({ imageData: heldImageData(r.width, r.height, held), extra }))
  }

  dispose(nodeId: string): void {
    this.worker?.send({ type: 'dispose', nodeId })
  }

  disposeAll(): void {
    this.worker?.send({ type: 'disposeAll' })
  }
}
