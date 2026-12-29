/** What the page asks of `mediapipe.worker.ts`; each ask but `close` is answered with its `id`. */
import type { VisionTask } from './looks'

export type Ask =
  | { type: 'load'; task: VisionTask; people: number }
  | { type: 'look'; task: VisionTask; frame: ImageBitmap; at: number; people: number }
  | { type: 'loadAudio' }
  | { type: 'classify'; samples: Float32Array; rate: number }
  | { type: 'close'; task: VisionTask | 'audio' }

export type Answer = { id: number; value: unknown } | { id: number; failed: string }
