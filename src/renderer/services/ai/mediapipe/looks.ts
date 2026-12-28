/** What MediaPipe's tasks answer, as plain data: it crosses from a worker as it is. */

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

/** MediaPipe's own `Classifications` (a face's blendshapes). */
export interface Classifications {
  categories: Array<{ categoryName: string; score: number }>
  headIndex?: number
  headName?: string
}

export interface FaceResult {
  landmarks: Point3D[][]
  blendshapes: Classifications[]
  /** Each face's 4×4 transformation matrix: 16 numbers, column-major (MediaPipe's `Matrix.data`). */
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

export interface AudioClassificationResult {
  categories: Array<{ categoryName: string; score: number }>
  timestampMs: number
}

/** What each vision task answers. */
export interface Looks {
  hand: HandResult
  face: FaceResult
  pose: PoseResult
  object: ObjectDetectionResult
  segmentation: SegmentationResult
  gesture: GestureResult
}

/** What a vision task is called here. */
export type VisionTask = keyof Looks
