/**
 * The MediaPipe service (services/ai/MediaPipeService.ts) for the recorders, as its audio
 * classifier is: loaded on first use, `isLoading` while it loads, and a caller who comes while it
 * does answered with nothing. Its methods keep the service's shape, awaits and all, so what a node
 * sees settle, and when, is the app's.
 *
 * A load (`['mpLoad', kind]`, logged) lands before the next frame, or the n-th from now after a
 * story's `{ mpLoadFrames: n }`; it fails, from then on, as a story says (`{ mpLoadFail }`; `null`
 * puts it right). Each frame's landings are recorded before it (`{ mpLanded: n }`).
 *
 * A classification is YAMNet's in stand-in: a score for each of a few of its classes, from
 * xorshift32 seeded with the FNV-1a of the samples' bytes (silence: Silence, sure of it), highest
 * first, as the service hands them on (one result's categories). Each is logged with what was
 * asked and the answer (`['mpClassifyAudio', n, samples, rate, hash, categories]`), which the
 * native replay hands back to a request asking the same.
 *
 * The service lives for the case, as the app's does for the session: Stop and Play don't load
 * the model again.
 *
 * Pose is the service's too: a frame's time going back more than 100 ms closes the landmarker
 * (`['mpClose', 'pose']`) and the next look loads it again; a changed Max People is set on it
 * (`['mpSetOptions', 'pose', n]`). A vision model's load is awaited in the frame that wants it, as
 * the engine awaits the node, so it lands in that frame (or throws, as a story says). What the
 * camera sees is the story's (`{ mpBodies: [[x, y, size], …] }`: each body's torso middle and
 * shoulders-to-hips, 0–1 of the image, in the order MediaPipe lists them), swaying a little with
 * the camera's clock; the first Max People are found. Each body's 33 landmarks are a standing
 * figure's, jittered by xorshift32 seeded from the look and the body. Each look is logged
 * (`['mpDetectPose', n, video, timestamp, numPoses, bodies]`), and the native replay works the
 * landmarks out the same way.
 */
import type { NetCall } from './vectorFormat'
import { bytesHash } from './fakeGfx'
import { cameraTime, isFakeVideo } from './fakeCamera'

/** Some of YAMNet's classes, by the names its labels give them. */
const CLASSES = [
  'Speech', 'Music', 'Silence', 'Clapping', 'Whistling', 'Finger snapping', 'Laughter', 'Singing',
  'Guitar', 'Drum', 'Applause', 'Hands', 'Cough', 'Dog', 'Bird', 'Typing', 'Vehicle', 'Siren',
  'White noise', 'Inside, small room',
]

type Kind = 'audio' | 'pose'
type Category = { categoryName: string; score: number }
export type Landmark = { x: number; y: number; z: number; visibility: number; presence: number }
type Body = [number, number, number]

/**
 * A standing figure facing the camera, BlazePose's 33 points: x and y in torso lengths from the
 * torso's middle (+x the person's left, +y down), z toward the camera.
 */
const FIGURE: ReadonlyArray<readonly [number, number, number]> = [
  [0, -1.05, -0.3], [0.04, -1.12, -0.28], [0.07, -1.12, -0.28], [0.1, -1.12, -0.28],
  [-0.04, -1.12, -0.28], [-0.07, -1.12, -0.28], [-0.1, -1.12, -0.28], [0.15, -1.08, -0.1],
  [-0.15, -1.08, -0.1], [0.04, -0.97, -0.27], [-0.04, -0.97, -0.27], [0.3, -0.5, 0],
  [-0.3, -0.5, 0], [0.42, -0.05, 0.05], [-0.42, -0.05, 0.05], [0.46, 0.35, -0.05],
  [-0.46, 0.35, -0.05], [0.49, 0.43, -0.06], [-0.49, 0.43, -0.06], [0.47, 0.45, -0.07],
  [-0.47, 0.45, -0.07], [0.44, 0.42, -0.06], [-0.44, 0.42, -0.06], [0.2, 0.5, 0],
  [-0.2, 0.5, 0], [0.21, 1.15, 0.02], [-0.21, 1.15, 0.02], [0.22, 1.75, 0.08],
  [-0.22, 1.75, 0.08], [0.22, 1.82, 0.12], [-0.22, 1.82, 0.12], [0.25, 1.88, -0.02],
  [-0.25, 1.88, -0.02],
]

export class FakeMediaPipe {
  private loaded = new Set<Kind>()
  private loading = new Set<Kind>()
  /** A story's: loads fail with this message (none: they work). */
  loadFail: string | null = null
  /** A story's: how many frames on a load lands. */
  loadFrames = 1
  /** Requests made in the case. */
  private requests = 0
  /** Loads waiting to land, in the order asked, each with the frames left. */
  private queued: Array<{ frames: number; settle: () => void }> = []
  /** What the camera sees: a story's. */
  bodies: Body[] = []
  /** The service's: each task's last frame time, and how many bodies the landmarker looks for. */
  private lastTimestamp = new Map<Kind, number>()
  private numPoses = 1

  constructor(private readonly log: (call: NetCall) => void) {}

  reset(): void {
    this.loaded.clear()
    this.loading.clear()
    this.loadFail = null
    this.loadFrames = 1
    this.requests = 0
    this.queued = []
    this.bodies = []
    this.lastTimestamp.clear()
    this.numPoses = 1
  }

  /** A frame begins: the loads due by now settled, in order. How many landed. */
  land(): number {
    for (const q of this.queued) q.frames--
    const due = this.queued.filter((q) => q.frames <= 0)
    this.queued = this.queued.filter((q) => q.frames > 0)
    for (const q of due) q.settle()
    return due.length
  }

  isLoading(kind: Kind): boolean {
    return this.loading.has(kind)
  }

  isLoaded(kind: Kind): boolean {
    return this.loaded.has(kind)
  }

  /** The library making the task (`createFromOptions`): lands as the story says. */
  private create(kind: Kind): Promise<void> {
    this.log(['mpLoad', kind])
    const fail = this.loadFail
    if (kind !== 'audio') {
      if (fail !== null) return Promise.reject(new Error(fail))
      this.loaded.add(kind)
      return Promise.resolve()
    }
    return new Promise<void>((resolve, reject) => {
      this.queued.push({
        frames: this.loadFrames,
        settle: () => {
          if (fail !== null) return reject(new Error(fail))
          this.loaded.add(kind)
          resolve()
        },
      })
    })
  }

  async loadAudioClassifier(): Promise<void> {
    if (this.loaded.has('audio') || this.loading.has('audio')) return
    this.loading.add('audio')
    try {
      await this.create('audio')
    } finally {
      this.loading.delete('audio')
    }
  }

  async classifyAudio(audioBuffer: Float32Array, sampleRate: number): Promise<{ categories: Category[]; timestampMs: number } | null> {
    if (!this.loaded.has('audio')) {
      await this.loadAudioClassifier()
    }
    if (!this.loaded.has('audio') || audioBuffer.length === 0) {
      return null
    }
    const n = ++this.requests
    const hash = bytesHash(new Uint8Array(audioBuffer.buffer, audioBuffer.byteOffset, audioBuffer.byteLength))
    const categories = yamnet(audioBuffer, hash)
    this.log(['mpClassifyAudio', n, audioBuffer.length, sampleRate, hash, categories])
    return { categories: categories.map((c) => ({ ...c })), timestampMs: 0 }
  }

  /** The service's `checkTimestampReset`: a frame time gone back resets the task. */
  private checkTimestampReset(kind: Kind, timestamp: number): number {
    const last = this.lastTimestamp.get(kind) ?? 0
    if (timestamp < last - 100) {
      this.close(kind)
      this.lastTimestamp.set(kind, timestamp)
      return timestamp
    }
    const safe = Math.max(timestamp, last + 1)
    this.lastTimestamp.set(kind, safe)
    return safe
  }

  /** The service's `dispose(kind)`: the task closed, to load again when next wanted. */
  private close(kind: Kind): void {
    if (this.loaded.delete(kind)) this.log(['mpClose', kind])
    this.lastTimestamp.delete(kind)
  }

  async loadPoseLandmarker(): Promise<void> {
    if (this.loaded.has('pose') || this.loading.has('pose')) return
    this.loading.add('pose')
    try {
      await this.create('pose')
    } finally {
      this.loading.delete('pose')
    }
  }

  async detectPose(video: HTMLVideoElement, timestamp: number, maxPeople = 1): Promise<{ landmarks: Landmark[][]; worldLandmarks: Landmark[][]; segmentationMasks: [] } | null> {
    const safe = this.checkTimestampReset('pose', timestamp)
    if (!this.loaded.has('pose')) {
      this.numPoses = maxPeople
      await this.loadPoseLandmarker()
    }
    if (this.loaded.has('pose') && this.numPoses !== maxPeople) {
      this.numPoses = maxPeople
      this.log(['mpSetOptions', 'pose', maxPeople])
      await Promise.resolve()
    }
    // A camera's `<video>` (anything else: MediaPipe throws, and the service answers nothing).
    if (!this.loaded.has('pose') || !isFakeVideo(video) || video.readyState < 2) return null
    const n = ++this.requests
    const found = this.bodies.slice(0, Math.max(0, this.numPoses))
    const handle = (video as unknown as { [k: symbol]: string })[Symbol.for('latch.handle')]
    this.log(['mpDetectPose', n, handle, safe, this.numPoses, found.length])
    const t = cameraTime()
    const people = found.map((b, i) => figure(n, i, b, t))
    return { landmarks: people.map((p) => p.landmarks), worldLandmarks: people.map((p) => p.worldLandmarks), segmentationMasks: [] }
  }

  dispose(): void {}
}

/** xorshift32 from `seed`, each draw 0–1. */
function draws(seed: number): () => number {
  let x = seed >>> 0 || 1
  return () => {
    x ^= x << 13
    x >>>= 0
    x ^= x >>> 17
    x ^= x << 5
    x >>>= 0
    return x / 2 ** 32
  }
}

/** 0 → 1 → 0 over each whole of `u`. */
const triangle = (u: number): number => 1 - 2 * Math.abs(u - Math.floor(u) - 0.5)

/** Body `i` of look `n`: where the story put it, swayed by the clock, jittered. */
function figure(n: number, i: number, [cx, cy, size]: Body, t: number): { landmarks: Landmark[]; worldLandmarks: Landmark[] } {
  const next = draws(Math.imul(n, 0x9e3779b1) ^ Math.imul(i + 1, 0x85ebca77))
  const x0 = cx + 0.04 * (triangle(t / 3 + i * 0.25) - 0.5)
  const point = (x: number, y: number, z: number, jitter: number): Landmark => {
    const jx = (next() - 0.5) * jitter
    const jy = (next() - 0.5) * jitter
    const jz = (next() - 0.5) * jitter
    const visibility = 0.6 + 0.4 * next()
    const presence = 0.6 + 0.4 * next()
    return { x: Math.fround(x + jx), y: Math.fround(y + jy), z: Math.fround(z + jz), visibility: Math.fround(visibility), presence: Math.fround(presence) }
  }
  const landmarks = FIGURE.map(([dx, dy, dz]) => point(x0 + dx * size, cy + dy * size, dz * size, 0.01 * size))
  const worldLandmarks = FIGURE.map(([dx, dy, dz]) => point(dx * 0.5, dy * 0.5, dz * 0.5, 0.005))
  return { landmarks, worldLandmarks }
}

/** The stand-in model's scores for `samples`, highest first (ties in class order). */
function yamnet(samples: Float32Array, hash: string): Category[] {
  if (samples.every((s) => s === 0)) {
    return CLASSES.map((name, i) => ({ categoryName: name, score: name === 'Silence' ? Math.fround(0.96875) : Math.fround((CLASSES.length - i) / 256) }))
      .sort((a, b) => b.score - a.score)
  }
  let x = parseInt(hash, 16) >>> 0 || 1
  const scores = CLASSES.map((name) => {
    x ^= x << 13
    x >>>= 0
    x ^= x >>> 17
    x ^= x << 5
    x >>>= 0
    return { categoryName: name, score: Math.fround(x / 2 ** 32) }
  })
  return scores.sort((a, b) => b.score - a.score)
}
