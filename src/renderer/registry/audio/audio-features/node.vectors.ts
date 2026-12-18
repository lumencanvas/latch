/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio (tests/helpers/fakeAudio.ts), whose audio tap is posted each 1024-sample block
 * as the clock passes it: a `saw:` source's sawtooths, noise from any other, silence from a
 * `silence…` one.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { inputs?: Record<string, unknown>; stop?: boolean; dt?: number }

/** Frames `dt` apart (1/60 s unless one says). */
const story = (frames: Frame[]): Step[] => {
  let t = 1
  return frames.map((f) => {
    const dt = f.dt ?? 1 / 60
    t = Math.round((t + dt) * 1e6) / 1e6
    return { inputs: f.inputs ?? {}, controls: {}, stop: f.stop, dt, t }
  })
}

const on = (audio: unknown, more: Frame = {}): Frame => ({ inputs: { audio }, ...more })
const times = (n: number, f: Frame): Frame[] => Array.from({ length: n }, () => f)
const tone = { $audio: 'saw:440' }
const high = { $audio: 'saw:3000' }
const mic = { $audio: 'mic' }
const silence = { $audio: 'silence' }

export default defineVectors({
  net: [
    // Silence, then notes coming in (onsets) at a frame rate's pace: features held between the
    // frames that bring no block; a brighter note; noise; silence again (no features, flux 0).
    story([
      ...times(8, on(silence)),
      ...times(10, on(tone)),
      ...times(8, on(silence)),
      ...times(10, on(high)),
      ...times(6, on(silence)),
      ...times(6, on(tone)),
      ...times(10, on(mic)),
      ...times(8, on(silence)),
    ]),
    // Longer frames; unplugged and something that isn't audio; Stop and on again.
    story([
      ...times(4, on(mic, { dt: 0.1 })),
      on(null, { dt: 0.1 }),
      on({ a: 1 }, { dt: 0.1 }),
      ...times(3, on(tone, { dt: 0.1 })),
      on(tone, { dt: 0.1, stop: true }),
      ...times(4, on(tone, { dt: 0.1 })),
    ]),
  ],
})
