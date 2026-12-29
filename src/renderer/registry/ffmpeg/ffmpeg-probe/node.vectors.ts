/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): a source
 * read by the fake ffmpeg.wasm (tests/helpers/fakeFfmpeg.ts), whose loads and runs land a frame
 * after they start, and whose log describes the input as the story's `ffmpegMedia` says.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'
import type { FakeMedia } from '../../../../../tests/helpers/fakeFfmpeg'

const clip = { $blob: 'clip' }
const other = { $blob: 'other' }
const blobs: NetEvent[] = [
  { blob: ['clip', 'video/webm', [26, 69, 223, 163, 1, 2, 3, 4]] },
  { blob: ['other', 'video/mp4', [0, 0, 0, 24, 102, 116, 121, 112]] },
]
const run = (source: unknown, extra: Partial<Step> = {}): Step => ({ inputs: { source }, controls: {}, ...extra })
const silent: FakeMedia = { duration: 61.5, video: ['h264', 1280, 720, 29.97], audio: null, frames: 3 }

export default defineVectors({
  net: [
    // Loaded on first use, then run: described when the run lands; the same source again isn't
    // run again, Run runs it again on the loaded FFmpeg, a new source runs by itself.
    [
      run(clip, { net: blobs }),
      run(clip),
      run(clip),
      run(clip),
      run(clip, { inputs: { source: clip, run: 1 } }),
      run(clip, { inputs: { source: clip, run: 0 } }),
      run(other, { net: [{ ffmpegMedia: silent }] }),
      run(other),
      run(other),
    ],
    // Nothing usable (an empty URL waits; Run says what's needed), Auto off (only Run runs it),
    // a file that isn't media, a crash (the engine starts afresh for the next run), a load that
    // fails (the status says so until a load works).
    [
      run(''),
      run('', { inputs: { source: '', run: 1 } }),
      run(clip, { net: blobs, controls: { auto: false } }),
      run(clip, { controls: { auto: false } }),
      run(clip, { inputs: { source: clip, run: 1 }, controls: { auto: false }, net: [{ ffmpegMedia: { duration: 0, video: null, audio: null, frames: 0 } }] }),
      run(clip, { controls: { auto: false } }),
      run(clip, { controls: { auto: false } }),
      run(clip, { controls: { auto: false } }),
      run(other, { net: [{ ffmpegMedia: null }, { ffmpegCrash: 'RuntimeError: memory access out of bounds' }] }),
      run(other),
      run(other),
      run(other),
      run(clip, { net: [{ ffmpegCrash: null }, { ffmpegLoadFail: 'failed to import ffmpeg-core.js' }] }),
      run(clip),
      run(clip),
      run(other, { net: [{ ffmpegLoadFail: null }] }),
      run(other),
      run(other),
      run(other),
    ],
    // Answers two frames apart: a new source while FFmpeg loads (that load dropped when it lands,
    // a new one begun), while a run runs (FFmpeg stopped, loaded again), and Stop during a run
    // (the next Play loads FFmpeg again).
    [
      run(clip, { net: [...blobs, { ffmpegLandFrames: 2 }] }),
      run(other),
      run(other),
      run(other),
      run(other),
      run(other),
      run(clip),
      run(clip),
      run(clip),
      run(clip),
      run(clip),
      run(clip, { inputs: { source: clip, run: 1 } }),
      run(clip, { stop: true }),
      run(clip),
      run(clip),
      run(clip),
      run(clip),
    ],
    // A URL, fetched; something that isn't a source (Run says what's needed); one that won't fetch.
    [
      run('https://example.com/clip.mp4'),
      run('https://example.com/clip.mp4', { net: [{ respond: 0, status: 200, bytes: [0, 0, 0, 24, 102, 116] }] }),
      run('https://example.com/clip.mp4'),
      run('https://example.com/clip.mp4'),
      run({ name: 'clip.mp4' }),
      run({ name: 'clip.mp4' }, { inputs: { source: { name: 'clip.mp4' }, run: 1 } }),
      run('https://example.com/gone.mov'),
      run('https://example.com/gone.mov', { net: [{ respond: 1, status: 404, body: 'Not Found' }] }),
      run('https://example.com/gone.mov'),
    ],
    // In a flow, the last result is kept by the node's place: Play again with the same source
    // reuses it (nothing runs), Run runs it again, and a new source runs.
    [
      run(clip, { net: [...blobs, { flow: 'F' }] }),
      run(clip),
      run(clip),
      run(clip, { stop: true }),
      run(clip),
      run(clip, { inputs: { source: clip, run: 1 } }),
      run(clip, { inputs: { source: clip, run: 0 } }),
      run(clip, { stop: true }),
      run(other),
      run(other),
    ],
    // Progress as FFmpeg reports it, kept to 0–1, heard while the run runs: not as it lands (the
    // run is done by then) or after.
    [
      run(clip, { net: [...blobs, { ffmpegLandFrames: 3 }] }),
      run(clip),
      run(clip),
      run(clip),
      run(clip, { net: [{ ffmpegProgress: 0.42 }] }),
      run(clip, { net: [{ ffmpegProgress: 1.7 }] }),
      run(clip, { net: [{ ffmpegProgress: 0.5 }] }),
      run(clip, { net: [{ ffmpegProgress: 0.25 }] }),
    ],
  ],
})
