/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): frames
 * (a list, or a zip of them) put together by the fake ffmpeg.wasm (tests/helpers/fakeFfmpeg.ts),
 * whose runs write their output as `fake <name> <hash>`, the hash of the arguments and the inputs.
 */
import { zipSync } from 'fflate'
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const PNG = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]
const JPG = [0xff, 0xd8, 0xff, 0xe0]
const png = (n: number) => [...PNG, n, n + 1, n + 2]
const jpg = (n: number) => [...JPG, n]
const MTIME = Date.UTC(2026, 11, 1, 12, 30, 0)
/** A zip of these files: stored or deflated (`level`), with one time so its bytes don't move. */
const zip = (files: Record<string, number[]>, level: 0 | 6 = 0): number[] =>
  [...zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, new Uint8Array(v)])), { level, mtime: MTIME })]

const blobs: NetEvent[] = [
  { blob: ['p1', 'image/png', png(1)] },
  { blob: ['p2', 'image/png', png(2)] },
  { blob: ['p3', '', png(3)] },
  { blob: ['j1', 'image/jpeg', jpg(1)] },
  { blob: ['j2', 'image/jpeg', jpg(2)] },
  // Record Video's PNG sequence: numbered out of order, with a Mac's and a hidden file's leftovers
  // and a note, deflated.
  { blob: ['seq', 'application/zip', zip({ 'take/frame 10.png': png(10), 'take/frame 2.png': png(2), 'take/frame 1.png': png(1), '__MACOSX/take/._frame 1.png': [0, 5, 22], 'take/.thumb.png': png(9), 'take/notes.txt': [104, 105] }, 6)] },
  { blob: ['jseq', 'application/zip', zip({ 'b.JPG': jpg(2), 'a.jpeg': jpg(1) })] },
  { blob: ['mixed', 'application/zip', zip({ 'f1.png': png(1), 'f2.jpg': jpg(2) })] },
  { blob: ['text', 'application/zip', zip({ 'f1.png': [104, 105] })] },
  { blob: ['empty', 'application/zip', zip({ 'notes.txt': [1, 2] })] },
  { blob: ['notzip', 'video/webm', [26, 69, 223, 163]] },
]
const run = (source: unknown, controls: Record<string, unknown> = {}, extra: Partial<Step> = {}): Step => ({ inputs: { source }, controls, ...extra })
const again = (source: unknown, controls: Record<string, unknown> = {}, extra: Partial<Step> = {}): Step => ({ inputs: { source, run: 1 }, controls, ...extra })
const list = (...names: string[]) => ({ $blobs: names })

export default defineVectors({
  net: [
    // A list of PNGs in list order, at a frame rate; JPEGs; a list mixing the two, or holding
    // something that isn't an image, fails; an empty list waits, and Run says what's needed.
    [
      run(list('p1', 'p2', 'p3'), { fps: 24 }, { net: blobs }),
      run(list('p1', 'p2', 'p3'), { fps: 24 }),
      run(list('p1', 'p2', 'p3'), { fps: 24 }),
      run(list('j2', 'j1'), { fps: 0 }),
      run(list('j2', 'j1'), { fps: 0 }),
      run(list('j2', 'j1'), { fps: 0 }),
      run(list('p1', 'j1')),
      run(list('p1', 'j1')),
      run([{ $blob: 'p1' }, 7]),
      run([]),
      again([]),
      run('', {}, { stop: true }),
    ],
    // Zips: frames in file-name order (numbers by their value), leftovers skipped, deflated or
    // stored; then what isn't a zip of frames.
    [
      run({ $blob: 'seq' }, {}, { net: blobs }),
      run({ $blob: 'seq' }),
      run({ $blob: 'seq' }),
      run({ $blob: 'jseq' }),
      run({ $blob: 'jseq' }),
      run({ $blob: 'jseq' }),
      run({ $blob: 'mixed' }),
      run({ $blob: 'mixed' }),
      run({ $blob: 'text' }),
      run({ $blob: 'text' }),
      run({ $blob: 'empty' }),
      run({ $blob: 'empty' }),
      run({ $blob: 'notzip' }),
      run({ $blob: 'notzip' }),
    ],
    // A list of URLs, each fetched in turn; one that won't fetch fails the run.
    [
      run(['https://example.com/a.png', 'https://example.com/b.png']),
      run(['https://example.com/a.png', 'https://example.com/b.png'], {}, { net: [{ respond: 0, status: 200, bytes: png(4) }] }),
      run(['https://example.com/a.png', 'https://example.com/b.png'], {}, { net: [{ respond: 1, status: 200, bytes: png(5) }] }),
      run(['https://example.com/a.png', 'https://example.com/b.png']),
      run(['https://example.com/a.png', 'https://example.com/b.png']),
      run(['https://example.com/a.png', 'https://example.com/gone.png']),
      run(['https://example.com/a.png', 'https://example.com/gone.png'], {}, { net: [{ respond: 2, status: 200, bytes: png(4) }] }),
      run(['https://example.com/a.png', 'https://example.com/gone.png'], {}, { net: [{ respond: 3, status: 404, body: 'Not Found' }] }),
      run(['https://example.com/a.png', 'https://example.com/gone.png']),
    ],
  ],
})
