/**
 * MediaPipe for the nodes: hands, faces, bodies, gestures, objects and segmentation in a video, and
 * what a sound is. Each task loads on first use, once a session.
 *
 * The tasks themselves are `mediapipe/tasks.ts`. They run in a worker (`mediapipe/besideThePage.ts`),
 * so a look doesn't hold up the frame it's asked in: its answer comes a frame or two later. The
 * page runs them itself where a worker can't, and segmentation always: a mask has to fit the very
 * picture it was made from.
 */
import { MEDIAPIPE_AUDIO_VERSION, MEDIAPIPE_VISION_VERSION } from '@/services/security/runtimePins'
import { MediaPipeBesideThePage } from './mediapipe/besideThePage'
import type {
  AudioClassificationResult,
  FaceResult,
  GestureResult,
  HandResult,
  Looks,
  ObjectDetectionResult,
  Point3D,
  PoseResult,
  SegmentationResult,
  VisionTask,
} from './mediapipe/looks'
import { MediaPipeTasks } from './mediapipe/tasks'

export type * from './mediapipe/looks'
export { NO_SIMD, pickAudioChunk } from './mediapipe/tasks'

// ============================================================================
// Gesture Recognition
// ============================================================================

export type GestureType = 'open' | 'closed' | 'pointing' | 'peace' | 'thumbs_up' | 'thumbs_down' | 'pinch' | 'unknown'

export interface FingerTips {
  thumb: Point3D | null
  index: Point3D | null
  middle: Point3D | null
  ring: Point3D | null
  pinky: Point3D | null
}

// Hand landmark indices
const HAND_LANDMARKS = {
  WRIST: 0,
  THUMB_CMC: 1, THUMB_MCP: 2, THUMB_IP: 3, THUMB_TIP: 4,
  INDEX_MCP: 5, INDEX_PIP: 6, INDEX_DIP: 7, INDEX_TIP: 8,
  MIDDLE_MCP: 9, MIDDLE_PIP: 10, MIDDLE_DIP: 11, MIDDLE_TIP: 12,
  RING_MCP: 13, RING_PIP: 14, RING_DIP: 15, RING_TIP: 16,
  PINKY_MCP: 17, PINKY_PIP: 18, PINKY_DIP: 19, PINKY_TIP: 20,
}

/**
 * Extract finger tip positions from hand landmarks
 */
export function extractFingerTips(landmarks: Point3D[]): FingerTips {
  if (landmarks.length < 21) {
    return { thumb: null, index: null, middle: null, ring: null, pinky: null }
  }

  return {
    thumb: landmarks[HAND_LANDMARKS.THUMB_TIP],
    index: landmarks[HAND_LANDMARKS.INDEX_TIP],
    middle: landmarks[HAND_LANDMARKS.MIDDLE_TIP],
    ring: landmarks[HAND_LANDMARKS.RING_TIP],
    pinky: landmarks[HAND_LANDMARKS.PINKY_TIP],
  }
}

/**
 * Recognize hand gesture from landmarks
 */
export function recognizeGesture(landmarks: Point3D[]): GestureType {
  if (landmarks.length < 21) return 'unknown'

  // Get key points
  const wrist = landmarks[HAND_LANDMARKS.WRIST]
  const thumbTip = landmarks[HAND_LANDMARKS.THUMB_TIP]
  const indexTip = landmarks[HAND_LANDMARKS.INDEX_TIP]
  const middleTip = landmarks[HAND_LANDMARKS.MIDDLE_TIP]
  const ringTip = landmarks[HAND_LANDMARKS.RING_TIP]
  const pinkyTip = landmarks[HAND_LANDMARKS.PINKY_TIP]

  const indexMcp = landmarks[HAND_LANDMARKS.INDEX_MCP]
  const middleMcp = landmarks[HAND_LANDMARKS.MIDDLE_MCP]
  const ringMcp = landmarks[HAND_LANDMARKS.RING_MCP]
  const pinkyMcp = landmarks[HAND_LANDMARKS.PINKY_MCP]

  // Helper to check if finger is extended
  const isExtended = (tip: Point3D, mcp: Point3D): boolean => {
    return tip.y < mcp.y - 0.05 // Finger tip is above MCP joint
  }

  const indexExtended = isExtended(indexTip, indexMcp)
  const middleExtended = isExtended(middleTip, middleMcp)
  const ringExtended = isExtended(ringTip, ringMcp)
  const pinkyExtended = isExtended(pinkyTip, pinkyMcp)

  // Calculate distance between thumb and index for pinch detection
  const pinchDistance = Math.sqrt(
    Math.pow(thumbTip.x - indexTip.x, 2) +
    Math.pow(thumbTip.y - indexTip.y, 2) +
    Math.pow(thumbTip.z - indexTip.z, 2)
  )

  // Pinch gesture
  if (pinchDistance < 0.05) {
    return 'pinch'
  }

  // Thumbs up/down
  const thumbExtended = thumbTip.y < wrist.y - 0.1
  const thumbDown = thumbTip.y > wrist.y + 0.1
  const othersCurled = !indexExtended && !middleExtended && !ringExtended && !pinkyExtended

  if (thumbExtended && othersCurled) {
    return 'thumbs_up'
  }
  if (thumbDown && othersCurled) {
    return 'thumbs_down'
  }

  // Peace sign
  if (indexExtended && middleExtended && !ringExtended && !pinkyExtended) {
    return 'peace'
  }

  // Pointing
  if (indexExtended && !middleExtended && !ringExtended && !pinkyExtended) {
    return 'pointing'
  }

  // Open hand
  if (indexExtended && middleExtended && ringExtended && pinkyExtended) {
    return 'open'
  }

  // Closed fist
  if (!indexExtended && !middleExtended && !ringExtended && !pinkyExtended) {
    return 'closed'
  }

  return 'unknown'
}

// ============================================================================
// Face Mesh Helpers
// ============================================================================

/** Degrees, 0 facing the camera; directions are the person's own (what Face → Avatar expects, mirror off). */
export interface HeadRotation {
  pitch: number  // nod: + looking down, − looking up
  yaw: number    // turn: + to their left (the image's right), − to their right
  roll: number   // tilt: + top of the head toward their right shoulder, − toward their left
}

export interface FaceBox {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Head rotation in degrees from a face's transformation matrix (4×4, column-major, as MediaPipe
 * gives it: the canonical face, facing the camera, to the face seen). Euler angles in YXZ order, in
 * the camera's frame (x to the image's right, y up, z toward the camera). Zeros for anything that
 * isn't a finite 4×4 matrix.
 */
export function extractHeadRotation(matrix: ArrayLike<number>): HeadRotation {
  if (!matrix || matrix.length < 16) return { pitch: 0, yaw: 0, roll: 0 }
  const m = (row: number, col: number) => matrix[col * 4 + row]
  const deg = 180 / Math.PI
  const pitch = Math.asin(Math.min(1, Math.max(-1, -m(1, 2)))) * deg
  const yaw = Math.atan2(m(0, 2), m(2, 2)) * deg
  const roll = Math.atan2(m(1, 0), m(1, 1)) * deg
  if (![pitch, yaw, roll].every(Number.isFinite)) return { pitch: 0, yaw: 0, roll: 0 }
  return { pitch, yaw, roll }
}

/**
 * Calculate face bounding box from landmarks
 */
export function calculateFaceBox(landmarks: Point3D[]): FaceBox {
  if (landmarks.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 }
  }

  let minX = Infinity, minY = Infinity
  let maxX = -Infinity, maxY = -Infinity

  for (const point of landmarks) {
    minX = Math.min(minX, point.x)
    minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x)
    maxY = Math.max(maxY, point.y)
  }

  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  }
}

/**
 * Extract key blendshape values
 */
export function extractBlendshapeValues(
  blendshapes: Array<{ categoryName: string; score: number }> | unknown
): Record<string, number> {
  const result: Record<string, number> = {}

  // Handle case where blendshapes is not an array
  if (!Array.isArray(blendshapes)) {
    return result
  }

  for (const shape of blendshapes) {
    if (shape && typeof shape.categoryName === 'string' && typeof shape.score === 'number') {
      result[shape.categoryName] = shape.score
    }
  }

  return result
}

// ============================================================================
// MediaPipe Service
// ============================================================================

/**
 * Installed `@mediapipe/tasks-{vision,audio}` versions. The JS glue is bundled from node_modules,
 * the WASM is fetched from the CDN, and they MUST be the same release (jsDelivr's `@latest` served
 * the bundled 0.10.x glue a newer WASM). Bump these together with the packages and their pins in
 * `runtimePins.ts` (unit tests check both against node_modules).
 */
export { MEDIAPIPE_VISION_VERSION, MEDIAPIPE_AUDIO_VERSION }

/** Something of MediaPipe's to load. */
type Task = VisionTask | 'audio'

/** Looked at on the page: a mask from an earlier picture would show around whoever moved since. */
const ON_THE_PAGE: ReadonlySet<Task> = new Set<Task>(['segmentation'])

class MediaPipeServiceImpl {
  private readonly page = new MediaPipeTasks({
    vision: () => import('@mediapipe/tasks-vision'),
    audio: () => import('@mediapipe/tasks-audio'),
  })
  /** Undefined until a task first loads; null where there's none, or it broke. */
  private beside: MediaPipeBesideThePage | null | undefined
  /** Where each loaded task runs. */
  private readonly loaded = new Map<Task, MediaPipeTasks | MediaPipeBesideThePage>()
  private readonly loading = new Set<Task>()

  /** Each task's last time: MediaPipe needs them to rise, and playback restarts from 0. */
  private readonly lastTimestamp = new Map<VisionTask, number>()

  /**
   * The time to look at, always later than the last: one well before it is a playback restart, and
   * resets the task.
   */
  checkTimestampReset(task: VisionTask, timestamp: number): number {
    const last = this.lastTimestamp.get(task) ?? 0
    let at = Math.max(timestamp, last + 1)
    // Not for a little jitter.
    if (timestamp < last - 100) {
      this.dispose(task)
      at = timestamp
    }
    this.lastTimestamp.set(task, at)
    return at
  }

  private worker(): MediaPipeBesideThePage | null {
    if (this.beside === undefined) this.beside = MediaPipeBesideThePage.possible() ? new MediaPipeBesideThePage(() => this.workerLost()) : null
    return this.beside
  }

  /** Its tasks load again when next asked for, on the page. */
  private workerLost(): void {
    for (const [task, where] of this.loaded) if (where === this.beside) this.loaded.delete(task)
    this.beside = null
  }

  /** Load `task` if it isn't, a pose landmarker to look for `maxPeople`. A task that's loading already isn't waited for. */
  async load(task: Task, maxPeople = 1): Promise<void> {
    if (this.loaded.has(task) || this.loading.has(task)) return
    this.loading.add(task)
    const loadIn = (where: MediaPipeTasks | MediaPipeBesideThePage) => (task === 'audio' ? where.loadAudio() : where.load(task, maxPeople))
    try {
      const worker = ON_THE_PAGE.has(task) ? null : this.worker()
      if (worker) {
        try {
          await loadIn(worker)
          this.loaded.set(task, worker)
          return
        } catch (e) {
          // It may be the worker (no WebGL there): the page has its own go, and its own error.
          console.warn(`[MediaPipe] ${task} didn't load in a worker, so the page runs it:`, e)
        }
      }
      await loadIn(this.page)
      this.loaded.set(task, this.page)
    } finally {
      this.loading.delete(task)
    }
  }

  // Each `detect…` loads its task on first use, then looks; each `look…` is the look alone, at once,
  // at a time `checkTimestampReset` gave, for a caller that can't wait (the Rust nodes' host). A
  // look is null with nothing loaded, no frame to see, or nothing seen yet.

  private async detect<T extends VisionTask>(task: T, video: HTMLVideoElement, timestamp: number, people = 1): Promise<Looks[T] | null> {
    const at = this.checkTimestampReset(task, timestamp)
    if (!this.loaded.has(task)) await this.load(task, people)
    return this.look(task, video, at, people)
  }

  private look<T extends VisionTask>(task: T, video: HTMLVideoElement, at: number, people = 1): Looks[T] | null {
    if (video.readyState < 2) return null
    try {
      return this.loaded.get(task)?.look(task, video, at, people) ?? null
    } catch (error) {
      console.error(`[MediaPipe] ${task} detection error:`, error)
      return null
    }
  }

  detectHands(video: HTMLVideoElement, timestamp: number): Promise<HandResult | null> {
    return this.detect('hand', video, timestamp)
  }

  lookHands(video: HTMLVideoElement, at: number): HandResult | null {
    return this.look('hand', video, at)
  }

  detectFace(video: HTMLVideoElement, timestamp: number): Promise<FaceResult | null> {
    return this.detect('face', video, timestamp)
  }

  lookFace(video: HTMLVideoElement, at: number): FaceResult | null {
    return this.look('face', video, at)
  }

  detectPose(video: HTMLVideoElement, timestamp: number, maxPeople = 1): Promise<PoseResult | null> {
    return this.detect('pose', video, timestamp, maxPeople)
  }

  lookPose(video: HTMLVideoElement, at: number, maxPeople: number): PoseResult | null {
    return this.look('pose', video, at, maxPeople)
  }

  detectObjects(video: HTMLVideoElement, timestamp: number): Promise<ObjectDetectionResult | null> {
    return this.detect('object', video, timestamp)
  }

  lookObjects(video: HTMLVideoElement, at: number): ObjectDetectionResult | null {
    return this.look('object', video, at)
  }

  segmentImage(video: HTMLVideoElement, timestamp: number): Promise<SegmentationResult | null> {
    return this.detect('segmentation', video, timestamp)
  }

  lookSegments(video: HTMLVideoElement, at: number): SegmentationResult | null {
    return this.look('segmentation', video, at)
  }

  recognizeGestures(video: HTMLVideoElement, timestamp: number): Promise<GestureResult | null> {
    return this.detect('gesture', video, timestamp)
  }

  lookGestures(video: HTMLVideoElement, at: number): GestureResult | null {
    return this.look('gesture', video, at)
  }

  async classifyAudio(audioBuffer: Float32Array, sampleRate: number): Promise<AudioClassificationResult | null> {
    if (!this.loaded.has('audio')) await this.load('audio')
    try {
      return (await this.loaded.get('audio')?.classify(audioBuffer, sampleRate)) ?? null
    } catch (error) {
      console.error('[MediaPipe] Audio classification error:', error)
      return null
    }
  }

  /** Whether `task` keeps its own pace: it can be asked every frame, and a look costs the frame nothing. */
  pacesItself(task: VisionTask): boolean {
    return this.loaded.get(task) instanceof MediaPipeBesideThePage
  }

  /** Close `task`, or every task. */
  dispose(task?: Task): void {
    for (const t of task ? [task] : [...this.loaded.keys()]) {
      this.loaded.get(t)?.close(t)
      this.loaded.delete(t)
      if (t !== 'audio') this.lastTimestamp.delete(t)
    }
    if (!task) this.lastTimestamp.clear()
  }

  isLoaded(task: Task): boolean {
    return this.loaded.has(task)
  }

  isLoading(task: Task): boolean {
    return this.loading.has(task)
  }
}

// Singleton instance
export const mediaPipeService = new MediaPipeServiceImpl()
