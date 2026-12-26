/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Frame
 * Delay's ring of targets (`${id}_r<slot>`) on the scripted renderer (tests/helpers/fakeGfx.ts).
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }
/** `n` frames on `cam` with these controls, `first` (what happened before it) on the first. */
const run = (n: number, controls: Record<string, unknown>, first?: Pick<Step, 'net'>): Step[] =>
  Array.from({ length: n }, (_, f) => ({ inputs: { source: cam }, controls, ...(f === 0 ? first : {}) }))

export default defineVectors({
  net: [
    // No texture, then a ring of 3: the delay grows to 3 and the slots go round; at half size.
    [
      { inputs: {}, controls: { frames: 3 } },
      { inputs: { source: 0 }, controls: { frames: 3 } },
      { inputs: { source: 'x' }, controls: { frames: 3 } },
      ...run(7, { frames: 3 }, { net: [{ texture: ['cam', 64, 48] }] }),
    ],
    // A shorter delay frees the slots it no longer needs and starts over; a longer one starts over
    // and frees nothing; the same length again keeps going. The delay wired over the control.
    [
      ...run(6, { frames: 5 }, { net: [{ texture: ['cam', 20, 10] }] }),
      ...run(3, { frames: 2 }),
      ...run(2, { frames: 4 }),
      { inputs: { source: cam, frames: 1 }, controls: { frames: 4 } },
      { inputs: { source: cam, frames: 1 }, controls: { frames: 4 } },
      { inputs: { source: cam, frames: null }, controls: { frames: 4 } },
    ],
    // The delay read as a number: a string, junk (30), 0 and below (1), half up, a boolean.
    [
      ...run(2, { frames: '2' }, { net: [{ texture: ['cam', 8, 8] }] }),
      ...run(2, { frames: 'abc' }),
      ...run(2, { frames: 0 }),
      ...run(2, { frames: -4 }),
      ...run(3, { frames: 1.5 }),
      ...run(2, { frames: true }),
    ],
    // Resolution: full, quarter, anything else is half; a new size starts the ring over. Odd
    // sizes round half up, never below 1.
    [
      ...run(2, { frames: 2, resolution: 'full' }, { net: [{ texture: ['cam', 33, 17] }] }),
      ...run(2, { frames: 2, resolution: 'quarter' }),
      ...run(2, { frames: 2, resolution: 'eighth' }),
      ...run(2, { frames: 2, resolution: 4 }),
      ...run(2, { frames: 2, resolution: null }),
      { inputs: { source: { $texture: 'dot' } }, controls: { frames: 2, resolution: 'quarter' }, net: [{ texture: ['dot', 1, 3] }] },
      { inputs: { source: { $texture: 'dot' } }, controls: { frames: 2, resolution: 'quarter' } },
      { inputs: { source: { $texture: 'thin' } }, controls: { frames: 2, resolution: 'full' }, net: [{ texture: ['thin', 0, 6] }] },
    ],
    // Memory caps the delay: 4096² full is 64 MB a frame (3 fit with the slot written), 8192² is
    // 256 MB (1, the least); half holds four times as many.
    [
      { inputs: { source: { $texture: 'k4' } }, controls: { frames: 10, resolution: 'full' }, net: [{ texture: ['k4', 4096, 4096] }] },
      ...Array.from({ length: 4 }, () => ({ inputs: { source: { $texture: 'k4' } }, controls: { frames: 10, resolution: 'full' } })),
      { inputs: { source: { $texture: 'k8' } }, controls: { frames: 600, resolution: 'full' }, net: [{ texture: ['k8', 8192, 8192] }] },
      { inputs: { source: { $texture: 'k8' } }, controls: { frames: 600, resolution: 'full' } },
      { inputs: { source: { $texture: 'k8' } }, controls: { frames: 600, resolution: 'half' } },
      { inputs: { source: { $texture: 'k8' } }, controls: { frames: 2, resolution: 'half' } },
    ],
    // The context lost: the slot written holds nothing, so the frame shown is the one read if
    // that slot holds one, else nothing.
    [
      ...run(3, { frames: 2 }, { net: [{ texture: ['cam', 16, 16] }] }),
      { inputs: { source: cam }, controls: { frames: 2 }, net: [{ gfxLost: true }] },
      ...run(3, { frames: 2 }),
      { inputs: { source: cam }, controls: { frames: 2 }, net: [{ gfxLost: false }] },
      ...run(3, { frames: 2 }),
    ],
    // A failed compile (the copy material, under `${id}_copy`), tried again the next frame.
    [
      { inputs: { source: cam }, controls: { frames: 2 }, net: [{ texture: ['cam', 8, 8] }, { gfxCompileFail: 'ERROR: 0:1: boom' }] },
      ...run(3, { frames: 2 }),
    ],
  ],
})
