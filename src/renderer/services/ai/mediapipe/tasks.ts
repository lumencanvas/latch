/**
 * MediaPipe's tasks: each made once, from pinned files, and asked for an answer at once. The page
 * and the worker (`mediapipe.worker.ts`) each have these of their own, so nothing here touches the
 * DOM or a store.
 */
import type { AudioClassifier } from '@mediapipe/tasks-audio'
import type { ImageSource } from '@mediapipe/tasks-vision'
import { fetchPinned, pinnedBlobUrl } from '@/services/security/pinnedFetch'
import { MEDIAPIPE_AUDIO, MEDIAPIPE_MODEL_FILES, MEDIAPIPE_VISION, pinOf, type RuntimeFiles } from '@/services/security/runtimePins'
import type { AudioClassificationResult, Detection, Looks, SegmentationResult, VisionTask } from './looks'

type Vision = typeof import('@mediapipe/tasks-vision')
type WasmFileset = Awaited<ReturnType<Vision['FilesetResolver']['forVisionTasks']>>

/** MediaPipe's own test for WebAssembly SIMD (a function returning a v128), which the builds LATCH loads need. */
const SIMD_TEST = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])
export const NO_SIMD = 'MediaPipe needs WebAssembly SIMD: Chrome or Edge 91, Firefox 89, Safari 16.4 or later'

/**
 * A MediaPipe fileset whose loader script and WASM are the pinned files, checked before either
 * runs and handed to MediaPipe as blob: URLs (it loads the script with a <script> tag and the WASM
 * by URL). The SIMD build: MediaPipe 1.3 ships no other (audio 1.1 still has one without, kept out
 * so both load alike), so a browser without SIMD is told so before the download.
 */
async function pinnedFileset(rt: RuntimeFiles, prefix: 'vision' | 'audio'): Promise<WasmFileset> {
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

/** A picture's own size, whatever it is. */
function sizeOf(picture: ImageSource): [number, number] {
  const p = picture as Partial<HTMLVideoElement & ImageBitmap>
  return p.videoWidth === undefined ? [p.width ?? 0, p.height ?? 0] : [p.videoWidth, p.videoHeight ?? 0]
}

/** A category mask (0 the background, 1 and up a person) as a picture: white where a person is. */
function maskPicture(mask: { width: number; height: number; getAsUint8Array(): Uint8Array } | undefined): ImageData | null {
  if (!mask) return null
  const found = mask.getAsUint8Array()
  const rgba = new Uint8ClampedArray(mask.width * mask.height * 4)
  for (let i = 0; i < found.length; i++) {
    rgba.fill(found[i] > 0 ? 255 : 0, i * 4, i * 4 + 3)
    rgba[i * 4 + 3] = 255
  }
  return new ImageData(rgba, mask.width, mask.height)
}

/** A task that's made. */
interface Made<T> {
  look(picture: ImageSource, at: number): T
  /** Look for this many from now on (the pose landmarker). */
  people?(n: number): void
  close(): void
}

/** How each vision task is made and asked. */
const VISION: {
  [T in VisionTask]: { model: string; make(vision: Vision, files: WasmFileset, model: Uint8Array, people: number): Promise<Made<Looks[T]>> }
} = {
  hand: {
    model: 'hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    async make({ HandLandmarker }, files, model) {
      const task = await HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetBuffer: model, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numHands: 2,
      })
      return {
        look(picture, at) {
          const r = task.detectForVideo(picture, at)
          return { landmarks: r.landmarks, worldLandmarks: r.worldLandmarks, handedness: r.handedness.flat() }
        },
        close: () => task.close(),
      }
    },
  },

  face: {
    model: 'face_landmarker/face_landmarker/float16/1/face_landmarker.task',
    async make({ FaceLandmarker }, files, model) {
      const task = await FaceLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetBuffer: model, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      })
      return {
        look(picture, at) {
          const r = task.detectForVideo(picture, at)
          return {
            landmarks: r.faceLandmarks,
            blendshapes: r.faceBlendshapes || [],
            transformationMatrixes: (r.facialTransformationMatrixes ?? []).map((m) => m.data),
          }
        },
        close: () => task.close(),
      }
    },
  },

  pose: {
    model: 'pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
    async make({ PoseLandmarker }, files, model, people) {
      const task = await PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetBuffer: model, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numPoses: people,
        outputSegmentationMasks: false, // Disable for performance
      })
      let now = people
      return {
        look(picture, at) {
          const r = task.detectForVideo(picture, at)
          return { landmarks: r.landmarks, worldLandmarks: r.worldLandmarks, segmentationMasks: [] }
        },
        people(n) {
          // With no model to fetch, MediaPipe applies this before it returns.
          if (n !== now) void task.setOptions({ numPoses: (now = n) })
        },
        close: () => task.close(),
      }
    },
  },

  object: {
    model: 'object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite',
    async make({ ObjectDetector }, files, model) {
      const task = await ObjectDetector.createFromOptions(files, {
        baseOptions: { modelAssetBuffer: model, delegate: 'GPU' },
        runningMode: 'VIDEO',
        maxResults: 10,
        scoreThreshold: 0.5,
      })
      return {
        look: (picture, at) => ({
          detections: task.detectForVideo(picture, at).detections.map((d): Detection => ({ boundingBox: d.boundingBox!, categories: d.categories })),
        }),
        close: () => task.close(),
      }
    },
  },

  segmentation: {
    model: 'image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite',
    async make({ ImageSegmenter }, files, model) {
      const task = await ImageSegmenter.createFromOptions(files, {
        baseOptions: { modelAssetBuffer: model, delegate: 'GPU' },
        runningMode: 'VIDEO',
        outputCategoryMask: true,
        outputConfidenceMasks: false,
      })
      return {
        look(picture, at): SegmentationResult {
          const mask = task.segmentForVideo(picture, at).categoryMask
          const [width, height] = mask ? [mask.width, mask.height] : sizeOf(picture)
          return { categoryMask: maskPicture(mask), confidenceMasks: [], width, height }
        },
        close: () => task.close(),
      }
    },
  },

  gesture: {
    model: 'gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task',
    async make({ GestureRecognizer }, files, model) {
      const task = await GestureRecognizer.createFromOptions(files, {
        baseOptions: { modelAssetBuffer: model, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      })
      return {
        look(picture, at) {
          const r = task.recognizeForVideo(picture, at)
          return {
            gestures: r.gestures.map((g) => g.map(({ categoryName, score }) => ({ categoryName, score }))),
            handedness: r.handedness.flat(),
            landmarks: r.landmarks,
            worldLandmarks: r.worldLandmarks,
          }
        },
        close: () => task.close(),
      }
    },
  },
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

const YAMNET = 'audio_classifier/yamnet/float32/1/yamnet.tflite'

/** MediaPipe's own two scripts. Its user brings them: a worker is one file, the page fetches them on first use. */
export interface MediaPipeScripts {
  vision(): Promise<Vision>
  audio(): Promise<typeof import('@mediapipe/tasks-audio')>
}

export class MediaPipeTasks {
  private readonly made = new Map<VisionTask, Made<Looks[VisionTask]>>()
  /** Each task's last time. */
  private readonly last = new Map<VisionTask, number>()
  private audio: AudioClassifier | null = null
  private turn: Promise<unknown> = Promise.resolve()

  constructor(private readonly scripts: MediaPipeScripts) {}

  /**
   * One at a time: MediaPipe hands each task its runtime through one global (`ModuleFactory`), which
   * it clears once the task is made, so of two made at once the second could find it gone.
   */
  private inTurn<T>(make: () => Promise<T>): Promise<T> {
    const mine = this.turn.then(make)
    this.turn = mine.catch(() => {})
    return mine
  }

  /** Make `task` if it isn't (the pose landmarker, to look for `people`). */
  async load(task: VisionTask, people = 1): Promise<void> {
    if (this.made.has(task)) return
    const files = await pinnedFileset(MEDIAPIPE_VISION, 'vision')
    const [vision, model] = await Promise.all([this.scripts.vision(), pinnedModel(VISION[task].model)])
    await this.inTurn(async () => {
      if (!this.made.has(task)) this.made.set(task, await VISION[task].make(vision, files, model, people))
    })
  }

  /**
   * What `task` sees in `picture` now, null when it isn't made. A time that doesn't rise would stop
   * MediaPipe for good, and two videos' frames can come to the worker in either order.
   */
  look<T extends VisionTask>(task: T, picture: ImageSource, at: number, people = 1): Looks[T] | null {
    const made = this.made.get(task)
    if (!made) return null
    const now = Math.max(at, (this.last.get(task) ?? -Infinity) + 1)
    this.last.set(task, now)
    made.people?.(people)
    return made.look(picture, now) as Looks[T]
  }

  async loadAudio(): Promise<void> {
    if (this.audio) return
    const files = await pinnedFileset(MEDIAPIPE_AUDIO, 'audio')
    const [{ AudioClassifier }, model] = await Promise.all([this.scripts.audio(), pinnedModel(YAMNET)])
    await this.inTurn(async () => {
      this.audio ??= await AudioClassifier.createFromOptions(files, {
        baseOptions: { modelAssetBuffer: model },
        // Every class's score (YAMNet has 521): each Audio Classifier node keeps its own top few
        // (its Max Results and Min Score), and its Scores output reads any class by name.
        maxResults: -1,
        scoreThreshold: 0,
      })
    })
  }

  /** What these samples sound like, or null for nothing. */
  classify(samples: Float32Array, rate: number): AudioClassificationResult | null {
    if (!this.audio || samples.length === 0) return null
    // classify() takes the samples at their own rate (it resamples to the model's; left out, it
    // assumes 48 kHz) and returns one result per chunk of the model's input (YAMNet: 0.975 s).
    const chunk = pickAudioChunk(this.audio.classify(samples, rate))
    if (!chunk) return null
    return {
      categories: chunk.categories.map((c) => ({ categoryName: c.categoryName, score: c.score })),
      timestampMs: chunk.timestampMs ?? Date.now(),
    }
  }

  close(task: VisionTask | 'audio'): void {
    if (task === 'audio') {
      this.audio?.close()
      this.audio = null
      return
    }
    this.made.get(task)?.close()
    this.made.delete(task)
    this.last.delete(task)
  }
}
