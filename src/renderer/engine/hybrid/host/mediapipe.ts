/**
 * MediaPipe for the Rust nodes, on the app's service. A look is answered within the node's frame,
 * as a TypeScript node's is; only a task's load is waited for, over as many frames as it takes. Landmarks cross flat, five numbers each: a face is 478 of them, every frame.
 */
import { mediaPipeService, type Point3D, type VisionTask } from '@/services/ai/MediaPipeService'
import { Tickets } from './tickets'

type Mark = Point3D & { visibility?: number; presence?: number }
type AudioAnswer = { categories: Array<{ categoryName: string; score: number }> | null } | { failed: string }

const flat = (all: Point3D[][]): Float64Array[] =>
  all.map((marks) => {
    const out = new Float64Array(marks.length * 5)
    marks.forEach((m: Mark, i) => out.set([m.x, m.y, m.z, m.visibility ?? 0, m.presence ?? NaN], i * 5))
    return out
  })

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export class MediaPipeHost {
  /** The time each task's next look is at, and the frame it was worked out for. */
  private readonly times = new Map<VisionTask, { asked: number; at: number }>()
  private readonly loads = new Set<VisionTask>()
  /** Loads that failed, until the node that asks next is told. */
  private readonly failures = new Map<VisionTask, string>()
  private readonly sounds = new Tickets<AudioAnswer>()

  loading(task: VisionTask | 'audio'): boolean {
    return mediaPipeService.isLoading(task)
  }

  pacesItself(task: VisionTask): boolean {
    return mediaPipeService.pacesItself(task)
  }

  /** True once `task` can look at time `asked`, false while it loads, or why its load failed. */
  ready(task: VisionTask, asked: number, maxPeople: number): boolean | string {
    const failed = this.failures.get(task)
    if (failed !== undefined) {
      this.failures.delete(task)
      this.times.delete(task)
      return failed
    }
    if (this.times.get(task)?.asked !== asked) this.times.set(task, { asked, at: mediaPipeService.checkTimestampReset(task, asked) })
    if (mediaPipeService.isLoaded(task)) return true
    if (!this.loads.has(task)) {
      this.loads.add(task)
      mediaPipeService
        .load(task, maxPeople)
        .catch((e: unknown) => this.failures.set(task, messageOf(e)))
        .finally(() => this.loads.delete(task))
    }
    return false
  }

  private at(task: VisionTask, asked: number): number {
    const at = this.times.get(task)?.at ?? asked
    this.times.delete(task)
    return at
  }

  pose(video: HTMLVideoElement, asked: number, maxPeople: number): { landmarks: Float64Array[]; world: Float64Array[] } | null {
    const r = mediaPipeService.lookPose(video, this.at('pose', asked), maxPeople)
    return r && { landmarks: flat(r.landmarks), world: flat(r.worldLandmarks) }
  }

  face(video: HTMLVideoElement, asked: number): { landmarks: Float64Array[]; blendshapes: unknown[]; matrices: Array<ArrayLike<number>> } | null {
    const r = mediaPipeService.lookFace(video, this.at('face', asked))
    return r && { landmarks: flat(r.landmarks), blendshapes: r.blendshapes.map((b) => b.categories), matrices: r.transformationMatrixes.map((m) => Array.from(m)) }
  }

  hands(video: HTMLVideoElement, asked: number): { landmarks: Float64Array[]; world: Float64Array[]; handedness: unknown[] } | null {
    const r = mediaPipeService.lookHands(video, this.at('hand', asked))
    return r && { landmarks: flat(r.landmarks), world: flat(r.worldLandmarks), handedness: r.handedness }
  }

  gestures(video: HTMLVideoElement, asked: number): { gestures: unknown[][]; landmarks: Float64Array[]; world: Float64Array[]; handedness: unknown[] } | null {
    const r = mediaPipeService.lookGestures(video, this.at('gesture', asked))
    return r && { gestures: r.gestures, landmarks: flat(r.landmarks), world: flat(r.worldLandmarks), handedness: r.handedness }
  }

  objects(video: HTMLVideoElement, asked: number): unknown[] | null {
    return mediaPipeService.lookObjects(video, this.at('object', asked))?.detections ?? null
  }

  segments(video: HTMLVideoElement, asked: number): ImageData | null {
    return mediaPipeService.lookSegments(video, this.at('segmentation', asked))?.categoryMask ?? null
  }

  classify(samples: Float32Array, rate: number): number {
    return this.sounds.start(
      mediaPipeService.classifyAudio(samples, rate).then(
        (r): AudioAnswer => ({ categories: r?.categories ?? null }),
        (e: unknown): AudioAnswer => ({ failed: messageOf(e) }),
      ),
    )
  }

  takeClassified(ticket: number): AudioAnswer | undefined {
    return this.sounds.take(ticket)
  }
}
