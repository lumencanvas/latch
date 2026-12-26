/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): frames
 * pulled by the fake ffmpeg.wasm (tests/helpers/fakeFfmpeg.ts), which writes one file for each
 * of the story's `ffmpegMedia` frames, `fake <name> <hash>` each; the zip of them is built as the
 * run lands, its times read from the clock then.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const clip = { $blob: 'clip' }
const other = { $blob: 'other' }
const blobs: NetEvent[] = [
  { blob: ['clip', 'video/webm', [26, 69, 223, 163, 9, 8]] },
  { blob: ['other', 'video/mp4', [0, 0, 0, 24, 102, 116]] },
]
const run = (source: unknown, controls: Record<string, unknown> = {}, extra: Partial<Step> = {}): Step => ({ inputs: { source }, controls, ...extra })
const again = (source: unknown, controls: Record<string, unknown> = {}, extra: Partial<Step> = {}): Step => ({ inputs: { source, run: 1 }, controls, ...extra })

export default defineVectors({
  net: [
    // A frame a second as PNGs: their URLs in order, a count, a zip of them. Then JPEGs from a
    // start, sized, capped; a cap past the most and a rate of 0; a video with no frames fails.
    [
      run(clip, {}, { net: blobs }),
      run(clip),
      run(clip),
      again(clip, { format: 'jpg', start: 1.5, width: 320.4, max: 2.6, fps: 2 }),
      run(clip, { format: 'jpg', start: 1.5, width: 320.4, max: 2.6, fps: 2 }),
      again(clip, { max: 5000, fps: 0, format: 'webp' }, { net: [{ ffmpegMedia: { duration: 9, video: ['h264', 1920, 1080, 24], audio: null, frames: 5 } }] }),
      run(clip, { max: 5000, fps: 0, format: 'webp' }),
      again(clip, {}, { net: [{ ffmpegMedia: { duration: 2, video: null, audio: 'aac', frames: 0 } }] }),
      run(clip),
      run(clip, {}, { stop: true }),
    ],
    // In a flow, the frames are kept by the node's place: Play again hands on the same list (the
    // same URLs); a new source replaces them.
    [
      run(clip, {}, { net: [...blobs, { flow: 'F' }] }),
      run(clip),
      run(clip),
      run(clip, {}, { stop: true }),
      run(clip),
      run(other),
      run(other),
      run(other),
      run(other, {}, { stop: true }),
      run(other),
    ],
  ],
})
