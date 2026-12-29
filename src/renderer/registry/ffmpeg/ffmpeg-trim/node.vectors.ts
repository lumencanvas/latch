/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): a source
 * cut by the fake ffmpeg.wasm (tests/helpers/fakeFfmpeg.ts), whose runs write their output as
 * `fake <name> <hash>`, the hash of the arguments and the input.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const clip = { $blob: 'clip' }
const raw = { $blob: 'raw' }
const blobs: NetEvent[] = [
  { blob: ['clip', 'video/quicktime', [0, 0, 0, 20, 102, 116, 121, 112]] },
  { blob: ['raw', '', [1, 2, 3]] },
]
const again = (source: unknown, controls: Record<string, unknown>, extra: Partial<Step> = {}): Step => ({ inputs: { source, run: 1 }, controls, ...extra })
const run = (source: unknown, controls: Record<string, unknown> = {}, extra: Partial<Step> = {}): Step => ({ inputs: { source }, controls, ...extra })

export default defineVectors({
  net: [
    // A copy cut keeps the format; an exact cut is MP4; an end before the start (or 0) runs to the
    // end; a negative start is 0; an unknown source becomes MP4.
    [
      run(clip, { start: 1.5, end: 4 }, { net: blobs }),
      run(clip, { start: 1.5, end: 4 }),
      run(clip, { start: 1.5, end: 4 }),
      again(clip, { start: 1.5, end: 4, exact: true }),
      run(clip, { start: 1.5, end: 4, exact: true }),
      again(clip, { start: 5, end: 2 }),
      run(clip, { start: 5, end: 2 }),
      again(clip, { start: -3, end: 0 }),
      run(clip, { start: -3, end: 0 }),
      run(raw, { start: 0.25, end: 0.75 }),
      run(raw, { start: 0.25, end: 0.75 }),
      run('https://example.com/talk.m4a?dl=1#t', { start: 10, end: 70 }),
      run('https://example.com/talk.m4a?dl=1#t', { start: 10, end: 70 }, { net: [{ respond: 0, status: 200, bytes: [0, 0, 0, 28] }] }),
      run('https://example.com/talk.m4a?dl=1#t', { start: 10, end: 70 }),
      run('https://example.com/talk.m4a?dl=1#t', { start: 10, end: 70 }),
    ],
  ],
})
