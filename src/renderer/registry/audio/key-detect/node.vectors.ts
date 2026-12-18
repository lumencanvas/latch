/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio (tests/helpers/fakeAudio.ts), whose audio tap is posted each 1024-sample block
 * as the clock passes it: a `saw:` source's sawtooths (a chord's summed), noise from any other,
 * silence from a `silence…` one.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; stop?: boolean; dt?: number }

/** Frames `dt` apart (0.1 s unless one says), controls carried over. */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let now = { ...controls }
  let t = 1
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    const dt = f.dt ?? 0.1
    t = Math.round((t + dt) * 1e6) / 1e6
    return { inputs: f.inputs ?? {}, controls: now, stop: f.stop, dt, t }
  })
}

const on = (audio: unknown, controls?: Record<string, unknown>, more: Frame = {}): Frame => ({ inputs: { audio }, controls, ...more })
const times = (n: number, f: Frame): Frame[] => Array.from({ length: n }, () => f)
const cMajor = { $audio: 'saw:262+330+392' }
const aMinor = { $audio: 'saw:220+262+330' }
const fSharp = { $audio: 'saw:370+466+554' }
const silence = { $audio: 'silence' }

export default defineVectors({
  net: [
    // A C major chord, then A minor over a short window and a long one; silence keeps the last
    // estimate; Reset forgets it; the window clamped to 1–120, anything not a number 10.
    story({ window: 2 }, [
      ...times(12, on(cMajor)),
      ...times(10, on(aMinor)),
      ...times(4, on(silence)),
      ...times(4, on(fSharp, { window: 120 })),
      on(fSharp, { window: 0 }),
      on(fSharp, { window: 500 }),
      on(fSharp, { window: 'abc' }),
      on(fSharp, { window: '3' }),
      { inputs: { audio: fSharp, reset: 1 } },
      { inputs: { audio: fSharp, reset: 1 } },
      ...times(3, on(fSharp)),
    ]),
    // Noise; unplugged and something that isn't audio; Stop and on again.
    story({}, [
      ...times(4, on({ $audio: 'mic' })),
      on(null),
      on('A'),
      ...times(3, on(cMajor)),
      on(cMajor, {}, { stop: true }),
      ...times(4, on(cMajor)),
    ]),
  ],
})
