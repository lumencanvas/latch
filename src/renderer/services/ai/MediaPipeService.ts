/**
 * MediaPipe Service
 *
 * Centralized service for MediaPipe vision tasks including:
 * - Hand landmark detection
 * - Face landmark detection (with blendshapes)
 * - Pose landmark detection
 * - Object detection
 *
 * Uses @mediapipe/tasks-vision for all tasks.
 */

import { fetchPinned, pinnedBlobUrl } from '@/services/security/pinnedFetch'
import {
  MEDIAPIPE_AUDIO,
  MEDIAPIPE_AUDIO_VERSION,
  MEDIAPIPE_MODEL_FILES,
  MEDIAPIPE_VISION,
  MEDIAPIPE_VISION_VERSION,
  pinOf,
  type RuntimeFiles,
} from '@/services/security/runtimePins'

// MediaPipe's own types (type-only: erased from the build; the runtime itself is fetched pinned).
// They were `any` until 1.10.2, which hid that a face's transformation matrix is a `Matrix`
// ({ rows, columns, data }), not an array: every head rotation came out NaN.
type FilesetResolver = typeof import('@mediapipe/tasks-vision')['FilesetResolver']
type HandLandmarker = import('@mediapipe/tasks-vision').HandLandmarker
type FaceLandmarker = import('@mediapipe/tasks-vision').FaceLandmarker
type PoseLandmarker = import('@mediapipe/tasks-vision').PoseLandmarker
type ObjectDetector = import('@mediapipe/tasks-vision').ObjectDetector
type ImageSegmenter = import('@mediapipe/tasks-vision').ImageSegmenter
type GestureRecognizer = import('@mediapipe/tasks-vision').GestureRecognizer
type AudioClassifier = import('@mediapipe/tasks-audio').AudioClassifier

// ============================================================================
// Result Types
// ============================================================================

export interface Point3D {
  x: number
  y: number
  z: number
}

export interface HandResult {
  landmarks: Point3D[][]
  worldLandmarks: Point3D[][]
  handedness: Array<{ categoryName: string; score: number }>
}

// MediaPipe Classifications type (from faceBlendshapes)
export interface Classifications {
  categories: Array<{ categoryName: string; score: number }>
  headIndex?: number
  headName?: string
}

export interface FaceResult {
  landmarks: Point3D[][]
  blendshapes: Classifications[]
  /** Each face's transformation matrix: 4×4, column-major (MediaPipe's `Matrix.data`). */
  transformationMatrixes: ArrayLike<number>[]
}

export interface PoseResult {
  landmarks: Point3D[][]
  worldLandmarks: Point3D[][]
  segmentationMasks: ImageData[]
}

export interface Detection {
  boundingBox: {
    originX: number
    originY: number
    width: number
    height: number
  }
  categories: Array<{
    categoryName: string
    score: number
    index: number
  }>
}

export interface ObjectDetectionResult {
  detections: Detection[]
}

export interface SegmentationResult {
  categoryMask: ImageData | null
  confidenceMasks: ImageData[]
  width: number
  height: number
}

export interface GestureResult {
  gestures: Array<Array<{ categoryName: string; score: number }>>
  handedness: Array<{ categoryName: string; score: number }>
  landmarks: Point3D[][]
  worldLandmarks: Point3D[][]
}

/** A task that looks at a video. */
export type VisionTask = 'hand' | 'face' | 'pose' | 'object' | 'segmentation' | 'gesture'

export interface AudioClassificationResult {
  categories: Array<{ categoryName: string; score: number }>
  timestampMs: number
}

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
 * The chunk to report from an audio classification: the first that has categories. The node sends
 * about one model chunk (1 s against YAMNet's 0.975 s), so a later chunk holds only the remainder.
 */
export function pickAudioChunk(
  results: ReadonlyArray<{ classifications: ReadonlyArray<{ categories: Array<{ categoryName: string; score: number }> }>; timestampMs?: number }> | null | undefined,
): { categories: Array<{ categoryName: string; score: number }>; timestampMs?: number } | null {
  for (const r of results ?? []) {
    const head = r.classifications[0]
    if (head?.categories.length) return { categories: head.categories, timestampMs: r.timestampMs }
  }
  return null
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
 * the WASM is fetched from the CDN, and they MUST be the same release. Bump these together with
 * the packages and their pins in `runtimePins.ts` (unit tests check both against node_modules).
 */
export { MEDIAPIPE_VISION_VERSION, MEDIAPIPE_AUDIO_VERSION }

/** MediaPipe's own test for WebAssembly SIMD (a function returning a v128), which the builds LATCH loads need. */
const SIMD_TEST = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])
export const NO_SIMD = 'MediaPipe needs WebAssembly SIMD: Chrome or Edge 91, Firefox 89, Safari 16.4 or later'

/**
 * A MediaPipe fileset whose loader script and WASM are the pinned files, checked before either
 * runs and handed to MediaPipe as blob: URLs (it loads the script with a <script> tag and the WASM
 * by URL). The SIMD build: MediaPipe 1.3 ships no other (audio 1.1 still has one without, kept out
 * so both load alike), so a browser without SIMD is told so before the download.
 */
async function pinnedFileset(rt: RuntimeFiles, prefix: 'vision' | 'audio'): Promise<{ wasmLoaderPath: string; wasmBinaryPath: string }> {
  let simd = false
  try {
    simd = WebAssembly.validate(SIMD_TEST)
  } catch {
    /* no WebAssembly at all */
  }
  if (!simd) throw new Error(NO_SIMD)
  const stem = `${prefix}_wasm_internal`
  const opts = { cache: rt.cache, what: rt.what }
  const [wasmLoaderPath, wasmBinaryPath] = await Promise.all([
    pinnedBlobUrl(pinOf(rt, `${stem}.js`), opts),
    pinnedBlobUrl(pinOf(rt, `${stem}.wasm`), opts),
  ])
  return { wasmLoaderPath, wasmBinaryPath }
}

/** A model's bytes, checked against its pin (`MEDIAPIPE_MODEL_FILES`) before MediaPipe gets them. */
function pinnedModel(path: string): Promise<Uint8Array<ArrayBuffer>> {
  const rt = MEDIAPIPE_MODEL_FILES
  return fetchPinned(pinOf(rt, path), { cache: rt.cache, what: `MediaPipe's model ${path.slice(path.lastIndexOf('/') + 1)}` })
}

class MediaPipeServiceImpl {
  private filesetResolver: Awaited<ReturnType<FilesetResolver['forVisionTasks']>> | null = null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private audioFilesetResolver: any = null // Audio-specific fileset
  private handLandmarker: HandLandmarker | null = null
  private faceLandmarker: FaceLandmarker | null = null
  private poseLandmarker: PoseLandmarker | null = null
  /** How many bodies the (shared) pose landmarker looks for now. */
  private numPoses = 1
  private objectDetector: ObjectDetector | null = null
  private imageSegmenter: ImageSegmenter | null = null
  private gestureRecognizer: GestureRecognizer | null = null
  private audioClassifier: AudioClassifier | null = null

  private loading = new Set<string>()

  // Track last timestamps to detect playback restarts
  // MediaPipe requires monotonically increasing timestamps
  private lastTimestamp: Map<string, number> = new Map()

  // MediaPipe's WASM comes from jsDelivr at the installed JS package's release (`@latest` served a
  // newer WASM to the bundled 0.10.x JS glue: the two must match), pinned by SHA-256 (runtimePins).

  // =========================================================================
  // Timestamp Management
  // =========================================================================

  /**
   * Check if timestamp went backwards (playback restart) and reset landmarker if needed.
   * MediaPipe requires monotonically increasing timestamps.
   * Returns the timestamp to use (always monotonically increasing).
   */
  checkTimestampReset(taskType: VisionTask, timestamp: number): number {
    const lastTs = this.lastTimestamp.get(taskType) ?? 0

    // If timestamp went backwards significantly, reset the landmarker
    // We use a threshold to avoid resetting on minor jitter
    if (timestamp < lastTs - 100) {
      this.dispose(taskType)
      this.lastTimestamp.set(taskType, timestamp)
      return timestamp
    }

    // Ensure timestamp is always increasing (handle minor backwards jumps)
    const safeTimestamp = Math.max(timestamp, lastTs + 1)
    this.lastTimestamp.set(taskType, safeTimestamp)
    return safeTimestamp
  }

  // =========================================================================
  // Initialization
  // =========================================================================

  private async ensureFileset(): Promise<void> {
    if (this.filesetResolver) return

    this.filesetResolver = await pinnedFileset(MEDIAPIPE_VISION, 'vision')
  }

  private async ensureAudioFileset(): Promise<void> {
    if (this.audioFilesetResolver) return

    this.audioFilesetResolver = await pinnedFileset(MEDIAPIPE_AUDIO, 'audio')
  }

  async loadHandLandmarker(): Promise<void> {
    if (this.handLandmarker || this.loading.has('hand')) return
    this.loading.add('hand')

    try {
      await this.ensureFileset()
      const { HandLandmarker } = await import('@mediapipe/tasks-vision')

      this.handLandmarker = await HandLandmarker.createFromOptions(this.filesetResolver!, {
        baseOptions: {
          modelAssetBuffer: await pinnedModel('hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'),
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numHands: 2,
      })

    } finally {
      this.loading.delete('hand')
    }
  }

  async loadFaceLandmarker(): Promise<void> {
    if (this.faceLandmarker || this.loading.has('face')) return
    this.loading.add('face')

    try {
      await this.ensureFileset()
      const { FaceLandmarker } = await import('@mediapipe/tasks-vision')

      this.faceLandmarker = await FaceLandmarker.createFromOptions(this.filesetResolver!, {
        baseOptions: {
          modelAssetBuffer: await pinnedModel('face_landmarker/face_landmarker/float16/1/face_landmarker.task'),
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      })

    } finally {
      this.loading.delete('face')
    }
  }

  async loadPoseLandmarker(): Promise<void> {
    if (this.poseLandmarker || this.loading.has('pose')) return
    this.loading.add('pose')

    try {
      await this.ensureFileset()
      const { PoseLandmarker } = await import('@mediapipe/tasks-vision')

      this.poseLandmarker = await PoseLandmarker.createFromOptions(this.filesetResolver!, {
        baseOptions: {
          modelAssetBuffer: await pinnedModel('pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'),
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numPoses: this.numPoses,
        outputSegmentationMasks: false, // Disable for performance
      })

    } finally {
      this.loading.delete('pose')
    }
  }

  async loadObjectDetector(): Promise<void> {
    if (this.objectDetector || this.loading.has('object')) return
    this.loading.add('object')

    try {
      await this.ensureFileset()
      const { ObjectDetector } = await import('@mediapipe/tasks-vision')

      this.objectDetector = await ObjectDetector.createFromOptions(this.filesetResolver!, {
        baseOptions: {
          modelAssetBuffer: await pinnedModel('object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite'),
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        maxResults: 10,
        scoreThreshold: 0.5,
      })

    } finally {
      this.loading.delete('object')
    }
  }

  async loadImageSegmenter(): Promise<void> {
    if (this.imageSegmenter || this.loading.has('segmentation')) return
    this.loading.add('segmentation')

    try {
      await this.ensureFileset()
      const { ImageSegmenter } = await import('@mediapipe/tasks-vision')

      this.imageSegmenter = await ImageSegmenter.createFromOptions(this.filesetResolver!, {
        baseOptions: {
          modelAssetBuffer: await pinnedModel('image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite'),
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        outputCategoryMask: true,
        outputConfidenceMasks: false,
      })

    } finally {
      this.loading.delete('segmentation')
    }
  }

  async loadGestureRecognizer(): Promise<void> {
    if (this.gestureRecognizer || this.loading.has('gesture')) return
    this.loading.add('gesture')

    try {
      await this.ensureFileset()
      const { GestureRecognizer } = await import('@mediapipe/tasks-vision')

      this.gestureRecognizer = await GestureRecognizer.createFromOptions(this.filesetResolver!, {
        baseOptions: {
          modelAssetBuffer: await pinnedModel('gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task'),
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      })

    } finally {
      this.loading.delete('gesture')
    }
  }

  async loadAudioClassifier(): Promise<void> {
    if (this.audioClassifier || this.loading.has('audio')) return
    this.loading.add('audio')

    try {
      await this.ensureAudioFileset()
      const { AudioClassifier } = await import('@mediapipe/tasks-audio')

      this.audioClassifier = await AudioClassifier.createFromOptions(this.audioFilesetResolver, {
        baseOptions: {
          modelAssetBuffer: await pinnedModel('audio_classifier/yamnet/float32/1/yamnet.tflite'),
        },
        // Every class's score (YAMNet has 521): each Audio Classifier node keeps its own top few
        // (its Max Results and Min Score), and its Scores output reads any class by name.
        maxResults: -1,
        scoreThreshold: 0,
      })

    } finally {
      this.loading.delete('audio')
    }
  }

  /** Load `task` if it isn't, a pose landmarker to look for `maxPeople`. */
  load(task: VisionTask, maxPeople = 1): Promise<void> {
    switch (task) {
      case 'hand': return this.loadHandLandmarker()
      case 'face': return this.loadFaceLandmarker()
      case 'object': return this.loadObjectDetector()
      case 'segmentation': return this.loadImageSegmenter()
      case 'gesture': return this.loadGestureRecognizer()
      case 'pose':
        if (!this.poseLandmarker) this.numPoses = maxPeople
        return this.loadPoseLandmarker()
    }
  }

  // =========================================================================
  // Detection Methods
  //
  // Each `detect…` loads its task on first use, then looks; the `look…` it ends with is the look
  // alone, at once, at a time `checkTimestampReset` gave, for a caller that can't wait (the Rust
  // nodes' host). A look is null with nothing loaded or no frame to see.
  // =========================================================================

  async detectHands(video: HTMLVideoElement, timestamp: number): Promise<HandResult | null> {
    // Check for timestamp reset (playback restart)
    const at = this.checkTimestampReset('hand', timestamp)
    if (!this.handLandmarker) await this.loadHandLandmarker()
    return this.lookHands(video, at)
  }

  lookHands(video: HTMLVideoElement, at: number): HandResult | null {
    if (!this.handLandmarker || video.readyState < 2) {
      return null
    }

    try {
      const result = this.handLandmarker.detectForVideo(video, at)

      return {
        landmarks: result.landmarks,
        worldLandmarks: result.worldLandmarks,
        handedness: result.handedness.flat(),
      }
    } catch (error) {
      console.error('[MediaPipe] Hand detection error:', error)
      return null
    }
  }

  async detectFace(video: HTMLVideoElement, timestamp: number): Promise<FaceResult | null> {
    // Check for timestamp reset (playback restart)
    const at = this.checkTimestampReset('face', timestamp)
    if (!this.faceLandmarker) await this.loadFaceLandmarker()
    return this.lookFace(video, at)
  }

  lookFace(video: HTMLVideoElement, at: number): FaceResult | null {
    if (!this.faceLandmarker || video.readyState < 2) {
      return null
    }

    try {
      const result = this.faceLandmarker.detectForVideo(video, at)

      return {
        landmarks: result.faceLandmarks,
        blendshapes: result.faceBlendshapes || [],
        transformationMatrixes: (result.facialTransformationMatrixes ?? []).map((m) => m.data),
      }
    } catch (error) {
      console.error('[MediaPipe] Face detection error:', error)
      return null
    }
  }

  async detectPose(video: HTMLVideoElement, timestamp: number, maxPeople = 1): Promise<PoseResult | null> {
    // Check for timestamp reset (playback restart)
    const at = this.checkTimestampReset('pose', timestamp)
    if (!this.poseLandmarker) await this.load('pose', maxPeople)
    if (this.poseLandmarker && this.numPoses !== maxPeople) await this.lookFor(maxPeople)
    return this.lookPose(video, at, maxPeople)
  }

  private lookFor(people: number): Promise<void> | undefined {
    this.numPoses = people
    return this.poseLandmarker?.setOptions({ numPoses: people })
  }

  lookPose(video: HTMLVideoElement, at: number, maxPeople: number): PoseResult | null {
    // With no model to fetch, MediaPipe applies this before it returns.
    if (this.poseLandmarker && this.numPoses !== maxPeople) void this.lookFor(maxPeople)
    if (!this.poseLandmarker || video.readyState < 2) {
      return null
    }

    try {
      const result = this.poseLandmarker.detectForVideo(video, at)

      return {
        landmarks: result.landmarks,
        worldLandmarks: result.worldLandmarks,
        segmentationMasks: [], // Disabled for performance
      }
    } catch (error) {
      console.error('[MediaPipe] Pose detection error:', error)
      return null
    }
  }

  async detectObjects(video: HTMLVideoElement, timestamp: number): Promise<ObjectDetectionResult | null> {
    // Check for timestamp reset (playback restart)
    const at = this.checkTimestampReset('object', timestamp)
    if (!this.objectDetector) await this.loadObjectDetector()
    return this.lookObjects(video, at)
  }

  lookObjects(video: HTMLVideoElement, at: number): ObjectDetectionResult | null {
    if (!this.objectDetector || video.readyState < 2) {
      return null
    }

    try {
      const result = this.objectDetector.detectForVideo(video, at)

      return {
        detections: result.detections.map((d: { boundingBox?: Detection['boundingBox']; categories: Detection['categories'] }) => ({
          boundingBox: d.boundingBox!,
          categories: d.categories,
        })),
      }
    } catch (error) {
      console.error('[MediaPipe] Object detection error:', error)
      return null
    }
  }

  async segmentImage(video: HTMLVideoElement, timestamp: number): Promise<SegmentationResult | null> {
    // Check for timestamp reset (playback restart)
    const at = this.checkTimestampReset('segmentation', timestamp)
    if (!this.imageSegmenter) await this.loadImageSegmenter()
    return this.lookSegments(video, at)
  }

  lookSegments(video: HTMLVideoElement, at: number): SegmentationResult | null {
    if (!this.imageSegmenter || video.readyState < 2) {
      return null
    }

    try {
      const result = this.imageSegmenter.segmentForVideo(video, at)

      // Convert MPImage to ImageData
      // MPImage can be converted via canvas or by accessing raw data
      let categoryMask: ImageData | null = null
      if (result.categoryMask) {
        const mpImage = result.categoryMask
        const width = mpImage.width
        const height = mpImage.height

        // Get the raw data - categoryMask contains category indices (0 = background, 1+ = foreground)
        // Try different methods depending on MediaPipe version
        let rawData: Uint8Array | Uint8ClampedArray | null = null

        if (typeof mpImage.getAsUint8Array === 'function') {
          rawData = mpImage.getAsUint8Array()
        } else if (mpImage.canvas) {
          // Fallback: draw to canvas and extract
          const ctx = mpImage.canvas.getContext('2d')
          if (ctx) {
            const imgData = ctx.getImageData(0, 0, width, height)
            categoryMask = imgData
          }
        }

        // Convert single-channel mask to RGBA ImageData
        if (rawData && !categoryMask) {
          const rgba = new Uint8ClampedArray(width * height * 4)
          for (let i = 0; i < rawData.length; i++) {
            const val = rawData[i]
            // Store category value in R channel, full opacity
            rgba[i * 4] = val > 0 ? 255 : 0     // R - person mask
            rgba[i * 4 + 1] = val > 0 ? 255 : 0 // G
            rgba[i * 4 + 2] = val > 0 ? 255 : 0 // B
            rgba[i * 4 + 3] = 255               // A
          }
          categoryMask = new ImageData(rgba, width, height)
        }
      }

      return {
        categoryMask,
        confidenceMasks: [],
        width: result.categoryMask?.width ?? video.videoWidth,
        height: result.categoryMask?.height ?? video.videoHeight,
      }
    } catch (error) {
      console.error('[MediaPipe] Image segmentation error:', error)
      return null
    }
  }

  async recognizeGestures(video: HTMLVideoElement, timestamp: number): Promise<GestureResult | null> {
    // Check for timestamp reset (playback restart)
    const at = this.checkTimestampReset('gesture', timestamp)
    if (!this.gestureRecognizer) await this.loadGestureRecognizer()
    return this.lookGestures(video, at)
  }

  lookGestures(video: HTMLVideoElement, at: number): GestureResult | null {
    if (!this.gestureRecognizer || video.readyState < 2) {
      return null
    }

    try {
      const result = this.gestureRecognizer.recognizeForVideo(video, at)

      return {
        gestures: result.gestures.map((g: Array<{ categoryName: string; score: number }>) =>
          g.map((category) => ({
            categoryName: category.categoryName,
            score: category.score,
          }))
        ),
        handedness: result.handedness.flat(),
        landmarks: result.landmarks,
        worldLandmarks: result.worldLandmarks,
      }
    } catch (error) {
      console.error('[MediaPipe] Gesture recognition error:', error)
      return null
    }
  }

  async classifyAudio(audioBuffer: Float32Array, sampleRate: number): Promise<AudioClassificationResult | null> {
    if (!this.audioClassifier) {
      await this.loadAudioClassifier()
    }

    if (!this.audioClassifier || audioBuffer.length === 0) {
      return null
    }

    try {
      // classify() takes the samples at their own rate (it resamples to the model's; left out, it
      // assumes 48 kHz) and returns one result per chunk of the model's input (YAMNet: 0.975 s).
      const results = this.audioClassifier.classify(audioBuffer, sampleRate)
      const chunk = pickAudioChunk(results)
      if (!chunk) return null
      return {
        categories: chunk.categories.map((c) => ({ categoryName: c.categoryName, score: c.score })),
        timestampMs: chunk.timestampMs ?? Date.now(),
      }
    } catch (error) {
      console.error('[MediaPipe] Audio classification error:', error)
      return null
    }
  }

  // =========================================================================
  // Lifecycle
  // =========================================================================

  dispose(taskType?: 'hand' | 'face' | 'pose' | 'object' | 'segmentation' | 'gesture' | 'audio'): void {
    if (!taskType || taskType === 'hand') {
      this.handLandmarker?.close()
      this.handLandmarker = null
      this.lastTimestamp.delete('hand')
    }
    if (!taskType || taskType === 'face') {
      this.faceLandmarker?.close()
      this.faceLandmarker = null
      this.lastTimestamp.delete('face')
    }
    if (!taskType || taskType === 'pose') {
      this.poseLandmarker?.close()
      this.poseLandmarker = null
      this.lastTimestamp.delete('pose')
    }
    if (!taskType || taskType === 'object') {
      this.objectDetector?.close()
      this.objectDetector = null
      this.lastTimestamp.delete('object')
    }
    if (!taskType || taskType === 'segmentation') {
      this.imageSegmenter?.close()
      this.imageSegmenter = null
      this.lastTimestamp.delete('segmentation')
    }
    if (!taskType || taskType === 'gesture') {
      this.gestureRecognizer?.close()
      this.gestureRecognizer = null
      this.lastTimestamp.delete('gesture')
    }
    if (!taskType || taskType === 'audio') {
      this.audioClassifier?.close()
      this.audioClassifier = null
    }

    if (!taskType) {
      this.filesetResolver = null
      this.audioFilesetResolver = null
      this.lastTimestamp.clear()
    }
  }

  isLoaded(taskType: 'hand' | 'face' | 'pose' | 'object' | 'segmentation' | 'gesture' | 'audio'): boolean {
    switch (taskType) {
      case 'hand': return this.handLandmarker !== null
      case 'face': return this.faceLandmarker !== null
      case 'pose': return this.poseLandmarker !== null
      case 'object': return this.objectDetector !== null
      case 'segmentation': return this.imageSegmenter !== null
      case 'gesture': return this.gestureRecognizer !== null
      case 'audio': return this.audioClassifier !== null
      default: return false
    }
  }

  isLoading(taskType: 'hand' | 'face' | 'pose' | 'object' | 'segmentation' | 'gesture' | 'audio'): boolean {
    return this.loading.has(taskType)
  }
}

// Singleton instance
export const mediaPipeService = new MediaPipeServiceImpl()
