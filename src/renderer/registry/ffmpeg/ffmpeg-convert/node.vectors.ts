/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): a source
 * converted by the fake ffmpeg.wasm (tests/helpers/fakeFfmpeg.ts), whose runs write their output
 * as `fake <name> <hash>`, the hash of the arguments and the input.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const clip = { $blob: 'clip' }
const other = { $blob: 'other' }
const blobs: NetEvent[] = [
  { blob: ['clip', 'video/webm', [26, 69, 223, 163, 1, 2, 3, 4]] },
  { blob: ['other', 'audio/ogg; codecs=opus', [79, 103, 103, 83, 0, 2]] },
]
const run = (source: unknown, controls: Record<string, unknown> = {}, extra: Partial<Step> = {}): Step => ({ inputs: { source }, controls, ...extra })
const again = (source: unknown, controls: Record<string, unknown> = {}, extra: Partial<Step> = {}): Step => ({ inputs: { source, run: 1 }, controls, ...extra })

export default defineVectors({
  net: [
    // Each preset, run by Run on one source: the result and its URL replace the last one's (a
    // GIF's is a picture's URL); a size and a frame rate where given; an unknown preset is MP4.
    [
      run(clip, {}, { net: blobs }),
      run(clip),
      run(clip),
      again(clip, { preset: 'gif', width: 320, fps: 10 }),
      run(clip, { preset: 'gif', width: 320, fps: 10 }),
      again(clip, { preset: 'gif' }),
      run(clip, { preset: 'gif' }),
      again(clip, { preset: 'webm', width: 640.6, fps: 24 }),
      run(clip, { preset: 'webm', width: 640.6, fps: 24 }),
      again(clip, { preset: 'mp3', width: -5 }),
      run(clip, { preset: 'mp3', width: -5 }),
      again(clip, { preset: 'wav' }),
      run(clip, { preset: 'wav' }),
      again(clip, { preset: 'avi', width: 1280, fps: 30 }),
      run(clip, { preset: 'avi', width: 1280, fps: 30 }),
      run(other, { preset: 'mp4' }),
      run(other, { preset: 'mp4' }),
      run(other, { preset: 'mp4' }, { stop: true }),
    ],
    // FFmpeg finishing without the output: the log's last error says why (its [component] cut
    // off), else the exit code; then a run that works.
    [
      run(clip, {}, { net: [...blobs, { ffmpegExit: [1, ['[libx264 @ 0x5f2] Error: width not divisible by 2', 'Conversion failed!']] }] }),
      run(clip),
      run(clip),
      again(clip, {}, { net: [{ ffmpegExit: [0, ['frame=  90 fps=0.0 q=-1.0 Lsize=N/A']] }] }),
      run(clip),
      again(clip, {}, { net: [{ ffmpegExit: [1, ['  [in.webm] Could not find codec parameters  ']] }] }),
      run(clip),
      again(clip, {}, { net: [{ ffmpegExit: null }] }),
      run(clip),
      run(clip),
    ],
    // In a flow, the result is kept by the node's place: Play again with the same source and
    // settings hands it on (a new URL), with other settings it runs.
    [
      run(clip, {}, { net: [...blobs, { flow: 'F' }] }),
      run(clip),
      run(clip),
      run(clip, {}, { stop: true }),
      run(clip),
      run(clip, { width: 320 }, { stop: true }),
      run(clip, { width: 320 }),
      run(clip, { width: 320 }),
      run(clip, { width: 320 }),
    ],
  ],
})
