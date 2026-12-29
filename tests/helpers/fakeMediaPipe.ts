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
 *
 * Faces and hands are the same people's. The face landmarker (one face) finds the first body's:
 * 478 points in a jittered lattice over the head, 52 blendshapes (xorshift, with the jaw, the
 * eyes, the smile and the brows moving with the clock) and the head's transformation matrix, a
 * rotation from a quaternion turning with the clock (no trig, so native makes the same bits).
 * The hand landmarker (two hands) finds the first two hands, each body's left then right, at its
 * wrists: 21 points shaped as a gesture, a different one every 1.5 s, handedness as MediaPipe
 * gives it for an image that isn't mirrored (the person's left hand is `Right`). Each look is
 * logged as a pose's is (`['mpDetectFace', n, video, timestamp, faces]`, `mpDetectHands`).
 * The gesture recognizer (its own task, two hands) finds the same hands and names each one's
 * shape as MediaPipe's canned gestures do (a pinch is `None`), sure of it by an xorshift draw
 * (`mpRecognizeGestures`).
 * The object detector (EfficientDet's labels) finds each body as a `person` box around the figure,
 * and what the bodies hold: the first body a `cell phone` at its right hand, the second a `cup` at
 * its left, the third a `book`, each in the video's pixels (rounded, as MediaPipe's are), sure of it
 * by an xorshift draw over its threshold (0.5), the surest first (`mpDetectObjects`).
 * The selfie segmenter's category mask is the video's size, white where a body is (its torso and
 * head) and black elsewhere, opaque; it's a handle naming the look (`mp-mask#<n>`), and the call
 * logs its size and its bytes' hash (`['mpSegment', n, video, timestamp, w, h, hash]`).
 */
import type { NetCall } from './vectorFormat'
import { bytesHash } from './hashes'
import { cameraTime, isFakeVideo } from './fakeCamera'

/** Some of YAMNet's classes, by the names its labels give them. */
const CLASSES = [
  'Speech', 'Music', 'Silence', 'Clapping', 'Whistling', 'Finger snapping', 'Laughter', 'Singing',
  'Guitar', 'Drum', 'Applause', 'Hands', 'Cough', 'Dog', 'Bird', 'Typing', 'Vehicle', 'Siren',
  'White noise', 'Inside, small room',
]

type Kind = 'audio' | 'pose' | 'face' | 'hand' | 'gesture' | 'object' | 'segmentation'
type Category = { categoryName: string; score: number }
type FullCategory = { index: number; score: number; categoryName: string; displayName: string }
export type Landmark = { x: number; y: number; z: number; visibility: number; presence: number }
/** A face's or a hand's point: their models give no visibility (0) and no presence. */
type Point = { x: number; y: number; z: number; visibility: number }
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
  checkTimestampReset(kind: Kind, timestamp: number): number {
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

  load(kind: Kind, maxPeople = 1): Promise<void> {
    switch (kind) {
      case 'pose':
        if (!this.loaded.has('pose')) this.numPoses = maxPeople
        return this.loadPoseLandmarker()
      case 'face': return this.loadFaceLandmarker()
      case 'hand': return this.loadHandLandmarker()
      case 'gesture': return this.loadGestureRecognizer()
      case 'object': return this.loadObjectDetector()
      case 'segmentation': return this.loadImageSegmenter()
      case 'audio': return this.loadAudioClassifier()
    }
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
    if (!this.loaded.has('pose')) await this.load('pose', maxPeople)
    return this.lookPose(video, safe, maxPeople)
  }

  lookPose(video: HTMLVideoElement, safe: number, maxPeople: number): { landmarks: Landmark[][]; worldLandmarks: Landmark[][]; segmentationMasks: [] } | null {
    if (this.loaded.has('pose') && this.numPoses !== maxPeople) {
      this.numPoses = maxPeople
      this.log(['mpSetOptions', 'pose', maxPeople])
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

  async loadFaceLandmarker(): Promise<void> {
    if (this.loaded.has('face') || this.loading.has('face')) return
    this.loading.add('face')
    try {
      await this.create('face')
    } finally {
      this.loading.delete('face')
    }
  }

  async detectFace(video: HTMLVideoElement, timestamp: number): Promise<{ landmarks: Point[][]; blendshapes: Array<{ categories: FullCategory[]; headIndex: number; headName: string }>; transformationMatrixes: number[][] } | null> {
    const safe = this.checkTimestampReset('face', timestamp)
    if (!this.loaded.has('face')) await this.loadFaceLandmarker()
    return this.lookFace(video, safe)
  }

  lookFace(video: HTMLVideoElement, safe: number): { landmarks: Point[][]; blendshapes: Array<{ categories: FullCategory[]; headIndex: number; headName: string }>; transformationMatrixes: number[][] } | null {
    if (!this.loaded.has('face') || !isFakeVideo(video) || video.readyState < 2) return null
    const n = ++this.requests
    const found = this.bodies.slice(0, 1)
    const handle = (video as unknown as { [k: symbol]: string })[Symbol.for('latch.handle')]
    this.log(['mpDetectFace', n, handle, safe, found.length])
    const t = cameraTime()
    const faces = found.map((b) => face(n, b, t))
    return {
      landmarks: faces.map((f) => f.landmarks),
      blendshapes: faces.map((f) => ({ categories: f.blendshapes, headIndex: 0, headName: '' })),
      transformationMatrixes: faces.map((f) => f.matrix),
    }
  }

  async loadHandLandmarker(): Promise<void> {
    if (this.loaded.has('hand') || this.loading.has('hand')) return
    this.loading.add('hand')
    try {
      await this.create('hand')
    } finally {
      this.loading.delete('hand')
    }
  }

  async detectHands(video: HTMLVideoElement, timestamp: number): Promise<{ landmarks: Point[][]; worldLandmarks: Point[][]; handedness: FullCategory[] } | null> {
    const safe = this.checkTimestampReset('hand', timestamp)
    if (!this.loaded.has('hand')) await this.loadHandLandmarker()
    return this.lookHands(video, safe)
  }

  lookHands(video: HTMLVideoElement, safe: number): { landmarks: Point[][]; worldLandmarks: Point[][]; handedness: FullCategory[] } | null {
    if (!this.loaded.has('hand') || !isFakeVideo(video) || video.readyState < 2) return null
    const n = ++this.requests
    const found = this.bodies.flatMap((b, i) => [[b, i, 1], [b, i, -1]] as const).slice(0, 2)
    const handle = (video as unknown as { [k: symbol]: string })[Symbol.for('latch.handle')]
    this.log(['mpDetectHands', n, handle, safe, found.length])
    const t = cameraTime()
    const hands = found.map(([b, i, side], k) => hand(n, k, b, i, side, t))
    return { landmarks: hands.map((h) => h.landmarks), worldLandmarks: hands.map((h) => h.worldLandmarks), handedness: hands.map((h) => h.handedness) }
  }

  async loadGestureRecognizer(): Promise<void> {
    if (this.loaded.has('gesture') || this.loading.has('gesture')) return
    this.loading.add('gesture')
    try {
      await this.create('gesture')
    } finally {
      this.loading.delete('gesture')
    }
  }

  async recognizeGestures(video: HTMLVideoElement, timestamp: number): Promise<{ gestures: Category[][]; handedness: FullCategory[]; landmarks: Point[][]; worldLandmarks: Point[][] } | null> {
    const safe = this.checkTimestampReset('gesture', timestamp)
    if (!this.loaded.has('gesture')) await this.loadGestureRecognizer()
    return this.lookGestures(video, safe)
  }

  lookGestures(video: HTMLVideoElement, safe: number): { gestures: Category[][]; handedness: FullCategory[]; landmarks: Point[][]; worldLandmarks: Point[][] } | null {
    if (!this.loaded.has('gesture') || !isFakeVideo(video) || video.readyState < 2) return null
    const n = ++this.requests
    const found = this.bodies.flatMap((b, i) => [[b, i, 1], [b, i, -1]] as const).slice(0, 2)
    const handle = (video as unknown as { [k: symbol]: string })[Symbol.for('latch.handle')]
    this.log(['mpRecognizeGestures', n, handle, safe, found.length])
    const t = cameraTime()
    const hands = found.map(([b, i, side], k) => hand(n, k, b, i, side, t))
    const gestures = found.map((_, k) => [cannedGesture(n, k, t)])
    return { gestures, handedness: hands.map((h) => h.handedness), landmarks: hands.map((h) => h.landmarks), worldLandmarks: hands.map((h) => h.worldLandmarks) }
  }

  async loadObjectDetector(): Promise<void> {
    if (this.loaded.has('object') || this.loading.has('object')) return
    this.loading.add('object')
    try {
      await this.create('object')
    } finally {
      this.loading.delete('object')
    }
  }

  async detectObjects(video: HTMLVideoElement, timestamp: number): Promise<{ detections: Detection[] } | null> {
    const safe = this.checkTimestampReset('object', timestamp)
    if (!this.loaded.has('object')) await this.loadObjectDetector()
    return this.lookObjects(video, safe)
  }

  lookObjects(video: HTMLVideoElement, safe: number): { detections: Detection[] } | null {
    if (!this.loaded.has('object') || !isFakeVideo(video) || video.readyState < 2) return null
    const n = ++this.requests
    const handle = (video as unknown as { [k: symbol]: string })[Symbol.for('latch.handle')]
    const detections = objects(n, this.bodies, video.videoWidth, video.videoHeight, cameraTime())
    this.log(['mpDetectObjects', n, handle, safe, detections.length])
    return { detections }
  }

  async loadImageSegmenter(): Promise<void> {
    if (this.loaded.has('segmentation') || this.loading.has('segmentation')) return
    this.loading.add('segmentation')
    try {
      await this.create('segmentation')
    } finally {
      this.loading.delete('segmentation')
    }
  }

  async segmentImage(video: HTMLVideoElement, timestamp: number): Promise<{ categoryMask: ImageData; confidenceMasks: []; width: number; height: number } | null> {
    const safe = this.checkTimestampReset('segmentation', timestamp)
    if (!this.loaded.has('segmentation')) await this.loadImageSegmenter()
    return this.lookSegments(video, safe)
  }

  lookSegments(video: HTMLVideoElement, safe: number): { categoryMask: ImageData; confidenceMasks: []; width: number; height: number } | null {
    if (!this.loaded.has('segmentation') || !isFakeVideo(video) || video.readyState < 2) return null
    const n = ++this.requests
    const handle = (video as unknown as { [k: symbol]: string })[Symbol.for('latch.handle')]
    const [w, h] = [video.videoWidth, video.videoHeight]
    const rgba = silhouettes(this.bodies, w, h, cameraTime())
    this.log(['mpSegment', n, handle, safe, w, h, bytesHash(new Uint8Array(rgba.buffer))])
    const mask = { data: rgba, width: w, height: h, colorSpace: 'srgb', [Symbol.for('latch.handle')]: `mp-mask#${n}` }
    return { categoryMask: mask as unknown as ImageData, confidenceMasks: [], width: w, height: h }
  }

  dispose(): void {}
}

/** The category mask of `bodies` in a `w` × `h` video: white on each body's torso and head. */
function silhouettes(bodies: Body[], w: number, h: number, t: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(w * h * 4)
  const shapes = bodies.map(([cx, cy, size], i) => [cx + 0.04 * (triangle(t / 3 + i * 0.25) - 0.5), cy, size])
  for (let py = 0; py < h; py++) {
    const v = (py + 0.5) / h
    for (let px = 0; px < w; px++) {
      const u = (px + 0.5) / w
      const on = shapes.some(([x0, cy, size]) => {
        if (Math.abs(u - x0) <= 0.3 * size && v >= cy - 0.9 * size && v <= cy + 1.8 * size) return true
        const dx = (u - x0) / (0.14 * size)
        const dy = (v - (cy - 1.05 * size)) / (0.18 * size)
        return dx * dx + dy * dy <= 1
      })
      const o = (py * w + px) * 4
      const c = on ? 255 : 0
      rgba[o] = c
      rgba[o + 1] = c
      rgba[o + 2] = c
      rgba[o + 3] = 255
    }
  }
  return rgba
}

type Detection = { boundingBox: { originX: number; originY: number; width: number; height: number; angle: number }; categories: FullCategory[] }

/** What the bodies hold, the first three's: the label, its index in EfficientDet's map, the hand. */
const HELD: ReadonlyArray<readonly [string, number, number]> = [['cell phone', 76, 16], ['cup', 46, 15], ['book', 83, 16]]

/** Look `n`'s detections of `bodies` in a `w` × `h` video: each body, then what it holds. */
function objects(n: number, bodies: Body[], w: number, h: number, t: number): Detection[] {
  const next = draws(Math.imul(n, 0x27d4eb2f) ^ 0x165667b1)
  const found: Detection[] = []
  const add = (label: string, index: number, x: number, y: number, bw: number, bh: number) => {
    const box = { originX: Math.round(x * w), originY: Math.round(y * h), width: Math.round(bw * w), height: Math.round(bh * h), angle: 0 }
    const score = Math.fround(0.5 + 0.5 * next())
    found.push({ boundingBox: box, categories: [{ index, score, categoryName: label, displayName: '' }] })
  }
  bodies.forEach(([cx, cy, size], i) => {
    const x0 = cx + 0.04 * (triangle(t / 3 + i * 0.25) - 0.5)
    add('person', 0, x0 - 0.55 * size, cy - 1.2 * size, 1.1 * size, 3.1 * size)
    const held = HELD[i]
    if (held) {
      const [fx, fy] = FIGURE[held[2]]
      add(held[0], held[1], x0 + fx * size - 0.08 * size, cy + fy * size - 0.1 * size, 0.16 * size, 0.2 * size)
    }
  })
  return found.sort((a, b) => b.categories[0].score - a.categories[0].score)
}

/** The canned gesture each of {@link SHAPES} is (MediaPipe's names; a pinch isn't one). */
const GESTURES = ['Open_Palm', 'Closed_Fist', 'Victory', 'Pointing_Up', 'Thumb_Up', 'Thumb_Down', 'None']

/** Hand `k` of look `n`'s gesture: its shape's, the score drawn. */
function cannedGesture(n: number, k: number, t: number): Category {
  const next = draws(Math.imul(n, 0x85ebca6b) ^ Math.imul(k + 1, 0xc2b2ae35))
  return { categoryName: GESTURES[(Math.floor(t / 1.5) + k) % SHAPES.length], score: Math.fround(0.3 + 0.7 * next()) }
}

/** Face Landmarker's blendshapes, in its order. */
const BLENDSHAPES = [
  '_neutral', 'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
  'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight', 'eyeBlinkLeft', 'eyeBlinkRight',
  'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookInLeft', 'eyeLookInRight', 'eyeLookOutLeft',
  'eyeLookOutRight', 'eyeLookUpLeft', 'eyeLookUpRight', 'eyeSquintLeft', 'eyeSquintRight',
  'eyeWideLeft', 'eyeWideRight', 'jawForward', 'jawLeft', 'jawOpen', 'jawRight', 'mouthClose',
  'mouthDimpleLeft', 'mouthDimpleRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthFunnel',
  'mouthLeft', 'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthPressLeft', 'mouthPressRight',
  'mouthPucker', 'mouthRight', 'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower',
  'mouthShrugUpper', 'mouthSmileLeft', 'mouthSmileRight', 'mouthStretchLeft', 'mouthStretchRight',
  'mouthUpperUpLeft', 'mouthUpperUpRight', 'noseSneerLeft', 'noseSneerRight',
]

/** The fraction of `u`. */
const frac = (u: number): number => u - Math.floor(u)

/** The face of body `[cx, cy, size]` at look `n` (the body MediaPipe lists first). */
function face(n: number, [cx, cy, size]: Body, t: number): { landmarks: Point[]; blendshapes: FullCategory[]; matrix: number[] } {
  const next = draws(Math.imul(n, 0x9e3779b1) ^ 0x27d4eb2f)
  // The head: where the figure's nose is, swayed as body 0's.
  const hx = cx + 0.04 * (triangle(t / 3) - 0.5)
  const hy = cy - 1.05 * size
  const landmarks: Point[] = []
  for (let i = 0; i < 478; i++) {
    const dx = frac(i * 0.6180339887498949) - 0.5
    const dy = (i + 0.5) / 478 - 0.5
    const jx = (next() - 0.5) * 0.004 * size
    const jy = (next() - 0.5) * 0.004 * size
    const jz = (next() - 0.5) * 0.004 * size
    landmarks.push({
      x: Math.fround(hx + 0.32 * size * dx + jx),
      y: Math.fround(hy + 0.42 * size * dy + jy),
      z: Math.fround(0.1 * size * (dx * dx + dy * dy) + jz),
      visibility: 0,
    })
  }
  const scores = BLENDSHAPES.map(() => 0.1 * next())
  const set = (name: string, v: number) => (scores[BLENDSHAPES.indexOf(name)] = v)
  set('jawOpen', triangle(t / 2))
  const blink = frac(t / 3) < 0.1 ? 0.92 : 0.04
  set('eyeBlinkLeft', blink)
  set('eyeBlinkRight', blink)
  set('mouthSmileLeft', 0.8 * triangle(t / 5 + 0.5))
  set('mouthSmileRight', 0.8 * triangle(t / 5 + 0.5))
  set('browInnerUp', 0.5 * triangle(t / 6))
  const blendshapes = BLENDSHAPES.map((categoryName, index) => ({ index, score: Math.fround(scores[index]), categoryName, displayName: '' }))
  // The head turned by the quaternion (1, b, a, c), normalized: about y by a (yaw), x by b
  // (pitch), z by c (roll); then moved to where the head is, in the model's centimetres.
  const a = 0.3 * (triangle(t / 4) - 0.5)
  const b = 0.2 * (triangle(t / 5 + 0.3) - 0.5)
  const c = 0.15 * (triangle(t / 7 + 0.6) - 0.5)
  const len = Math.sqrt(1 + a * a + b * b + c * c)
  const [w, x, y, z] = [1 / len, b / len, a / len, c / len]
  const r = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ]
  const move = [(hx - 0.5) * 40, (0.5 - hy) * 30, -60 + 40 * size]
  // Column-major, as MediaPipe gives it.
  const matrix: number[] = []
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      const v = col < 3 ? (row < 3 ? r[row][col] : 0) : row < 3 ? move[row] : 1
      matrix.push(Math.fround(v))
    }
  }
  return { landmarks, blendshapes, matrix }
}

/**
 * The gestures the hands make, each finger (index, middle, ring, pinky) out or curled and where
 * the thumb's tip is: alongside, up, down, or on the index finger's tip.
 */
const SHAPES: ReadonlyArray<{ fingers: [boolean, boolean, boolean, boolean]; thumb: 'side' | 'up' | 'down' | 'pinch' }> = [
  { fingers: [true, true, true, true], thumb: 'side' },
  { fingers: [false, false, false, false], thumb: 'side' },
  { fingers: [true, true, false, false], thumb: 'side' },
  { fingers: [true, false, false, false], thumb: 'side' },
  { fingers: [false, false, false, false], thumb: 'up' },
  { fingers: [false, false, false, false], thumb: 'down' },
  { fingers: [true, true, true, true], thumb: 'pinch' },
]

/**
 * Hand `k` of look `n`: body `i`'s left (`side` 1) or right hand (−1), at the figure's wrist, the
 * palm to the camera and the fingers up, in body sizes.
 */
function hand(n: number, k: number, [cx, cy, size]: Body, i: number, side: number, t: number): { landmarks: Point[]; worldLandmarks: Point[]; handedness: FullCategory } {
  const next = draws(Math.imul(n, 0x9e3779b1) ^ Math.imul(k + 1, 0x165667b1))
  const shape = SHAPES[(Math.floor(t / 1.5) + k) % SHAPES.length]
  const x0 = cx + 0.04 * (triangle(t / 3 + i * 0.25) - 0.5)
  const [fx, fy] = FIGURE[side > 0 ? 15 : 16]
  const wx = x0 + fx * size
  const wy = cy + fy * size
  // The thumb points to the middle of the body: away from the side the hand is on.
  const in_ = -side
  const tip = { side: [0.36, -0.32], up: [0.12, -0.58], down: [0.12, 0.52], pinch: [0.12, -0.76] }[shape.thumb]
  const thumb = [[0.12, -0.08], [0.22, -0.16], [0.3, -0.24], tip]
  const rows: Array<[number, number, number]> = [[0, 0, 0], ...thumb.map(([x, y]) => [x * in_, y, 0] as [number, number, number])]
  const across = [0.12, 0.03, -0.06, -0.14]
  shape.fingers.forEach((out, f) => {
    const reach = f === 3 ? 0.8 : 1
    const x = across[f] * in_
    rows.push([x, -0.4, 0])
    if (out) rows.push([x, -0.4 - 0.15 * reach, 0], [x, -0.4 - 0.26 * reach, 0], [x, -0.4 - 0.36 * reach, 0])
    else rows.push([x, -0.5, -0.05], [x, -0.42, -0.1], [x, -0.36, -0.1])
  })
  const point = (x: number, y: number, z: number, jitter: number): Point => ({
    x: Math.fround(x + (next() - 0.5) * jitter),
    y: Math.fround(y + (next() - 0.5) * jitter),
    z: Math.fround(z + (next() - 0.5) * jitter),
    visibility: 0,
  })
  const landmarks = rows.map(([x, y, z]) => point(wx + x * size, wy + y * size, z * size, 0.004 * size))
  const worldLandmarks = rows.map(([x, y, z]) => point(x * 0.08, y * 0.08, z * 0.08, 0.001))
  const right = side > 0
  const handedness = { index: right ? 1 : 0, score: Math.fround(0.9 + 0.1 * next()), categoryName: right ? 'Right' : 'Left', displayName: right ? 'Right' : 'Left' }
  return { landmarks, worldLandmarks, handedness }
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
