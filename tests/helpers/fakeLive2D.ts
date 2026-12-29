import type { NetCall } from './vectorFormat'
import { bytesHash } from './hashes'

/**
 * The Live2D node's renderer (`registry/characters/live2d/runtime.ts`: Cubism's Web Framework on
 * Cubism Core, drawing into a WebGL canvas) as the recorders run it: each view is logged as it's
 * made, loaded, told what to show and drawn, and a load answers as a story says (`l2dModel`) when
 * the next frame begins. The node's own work (finding the model's files, tracking, names, the
 * status) runs as it is; what Cubism does with a model (its motions, physics, the picture) is the
 * renderer's, checked against the browser's on its own.
 *
 * Its canvas is an overlay canvas nothing is drawn on in 2D, so its uploads log its size alone.
 */

/** A model's answer to a load (a story's `l2dModel`): what the view found in it, or its failure. */
export type FakeLive2DModel =
  | {
      expressions?: string[]
      motions?: Array<{ name: string; count: number }>
      parameters?: string[]
      warnings?: string[]
      /** Motions whose files didn't load, `${group}_${index}`: Play finds them and can't play them. */
      unplayable?: string[]
    }
  | { error: string }

type Loaded = Exclude<FakeLive2DModel, { error: string }>

interface Files {
  name: string
  settings: ArrayBuffer
}

export interface FakeLive2DInfo {
  expressions: string[]
  motions: Array<{ name: string; count: number }>
  parameters: string[]
  warnings: string[]
}

const empty = (): FakeLive2DInfo => ({ expressions: [], motions: [], parameters: [], warnings: [] })

export class FakeLive2D {
  /** A story's: a view fails to be made with this message from now on (null: views are made). */
  viewFail: string | null = null
  /** A story's: what a model of each name answers (none: a model with nothing in it). */
  private models = new Map<string, FakeLive2DModel>()
  private views = 0
  private loads = 0
  /** Loads waiting to land, in the order asked. */
  private queued: Array<() => void> = []

  constructor(readonly log: (call: NetCall) => void) {}

  reset(): void {
    this.viewFail = null
    this.models.clear()
    this.views = 0
    this.loads = 0
    this.queued = []
  }

  /** A story's: what loading the model named `name` answers from now on (null: the default). */
  setModel(name: string, answer: FakeLive2DModel | null): void {
    if (answer) this.models.set(name, answer)
    else this.models.delete(name)
  }

  get waiting(): boolean {
    return this.queued.length > 0
  }

  /** A frame begins: the loads asked before it land, in order. How many. */
  land(): number {
    const due = this.queued.splice(0)
    for (const settle of due) settle()
    return due.length
  }

  /** `new Live2DView(width, height)`. */
  view(width: number, height: number): FakeLive2DView {
    const n = ++this.views
    if (this.viewFail !== null) {
      this.log(['l2dView', n, width, height, { error: this.viewFail }])
      throw new Error(this.viewFail)
    }
    this.log(['l2dView', n, width, height])
    return new FakeLive2DView(this, n, width, height)
  }

  /** A view's load: logged, landing when the next frame begins. */
  load(view: number, files: Files, settle: (answer: FakeLive2DModel) => void): Promise<void> {
    const k = ++this.loads
    this.log(['l2dLoad', view, k, files.name, bytesHash(new Uint8Array(files.settings))])
    const answer = this.models.get(files.name) ?? {}
    return new Promise<void>((resolve, reject) => {
      this.queued.push(() => {
        try {
          settle(JSON.parse(JSON.stringify(answer)) as FakeLive2DModel)
          resolve()
        } catch (e) {
          reject(e)
        }
      })
    })
  }
}

/** One view (`Live2DView`), as the node uses it. */
export class FakeLive2DView {
  readonly canvas: HTMLCanvasElement
  info: FakeLive2DInfo = empty()
  private model: Loaded | null = null
  private disposed = false

  constructor(
    private readonly owner: FakeLive2D,
    readonly n: number,
    width: number,
    height: number,
  ) {
    this.canvas = document.createElement('canvas')
    this.canvas.width = width
    this.canvas.height = height
  }

  get ready(): boolean {
    return !!this.model
  }

  /** The model's files read and set up: what the story's model answers, when the next frame begins. */
  load(files: Files, isCurrent: () => boolean = () => true): Promise<void> {
    return this.owner.load(this.n, files, (answer) => {
      // A load the node has moved on from, or a view let go of, sets nothing (as Cubism's returns).
      if (!isCurrent() || this.disposed) return
      if ('error' in answer) throw new Error(answer.error)
      this.info = {
        expressions: answer.expressions ?? [],
        motions: answer.motions ?? [],
        parameters: answer.parameters ?? [],
        warnings: answer.warnings ?? [],
      }
      this.model = answer
    })
  }

  /** One of `group`'s motions (`index`, or any that loaded), forced over what plays. */
  play(group: string, index: number | null): boolean {
    this.owner.log(['l2dPlay', this.n, group, index])
    const m = this.model
    if (!m) return false
    const count = m.motions?.find((g) => g.name === group)?.count ?? 0
    const loaded = (i: number) => i < count && !(m.unplayable ?? []).includes(`${group}_${i}`)
    if (index !== null) return loaded(index)
    return Array.from({ length: count }, (_, i) => i).some(loaded)
  }

  setExpression(name: string | null): void {
    this.owner.log(['l2dExpression', this.n, name])
  }

  frame(
    dt: number,
    d: { values: Array<[string, number]>; mouth: number; look: [number, number]; blink: boolean; breath: boolean; idle: boolean },
    v: { zoom: number; x: number; y: number },
  ): void {
    this.owner.log(['l2dFrame', this.n, dt, d.values, d.mouth, d.look, d.blink, d.breath, d.idle, v.zoom, v.x, v.y])
  }

  unload(): void {
    this.owner.log(['l2dUnload', this.n])
    this.model = null
    this.info = empty()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.model = null
    this.owner.log(['l2dDispose', this.n])
  }
}
