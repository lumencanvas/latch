/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio (tests/helpers/fakeAudio.ts), whose audio tap is posted each 1024-sample block
 * as the clock passes it: a `saw:` source's sawtooths, noise from any other, silence from a
 * `silence…` one.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { inputs?: Record<string, unknown>; stop?: boolean; dt?: number }

/** Frames `dt` apart (0.1 s unless one says). */
const story = (frames: Frame[]): Step[] => {
  let t = 1
  return frames.map((f) => {
    const dt = f.dt ?? 0.1
    t = Math.round((t + dt) * 1e6) / 1e6
    return { inputs: f.inputs ?? {}, controls: {}, stop: f.stop, dt, t }
  })
}

const on = (audio: unknown, more: Frame = {}): Frame => ({ inputs: { audio }, ...more })
const reset = (audio: unknown): Frame => ({ inputs: { audio, reset: 1 } })
const tone = { $audio: 'saw:440' }
const mic = { $audio: 'mic' }
const silence = { $audio: 'silence' }
const times = (n: number, f: Frame): Frame[] => Array.from({ length: n }, () => f)

export default defineVectors({
  net: [
    // A tone: nothing the first frame (the tap is made after it), then momentary from 0.4 s,
    // short-term from 3 s, integrated throughout; Reset (an edge, held high once) starts
    // integrated over; noise; silence, which integrated's gate leaves out.
    story([
      ...times(36, on(tone)),
      reset(tone),
      reset(tone),
      ...times(6, on(tone)),
      ...times(8, on(mic)),
      ...times(8, on(silence)),
      on(mic),
    ]),
    // Swapped for noise and back; unplugged, and plugged into something that isn't audio; a
    // pause past the tap's 4 s, whose oldest blocks are dropped; Stop and on again.
    story([
      on(mic),
      on(mic),
      on(tone),
      on(mic),
      on(null),
      on(mic),
      on('A'),
      on(7),
      on(mic),
      on(mic, { dt: 5 }),
      on(mic),
      on(mic, { stop: true }),
      on(mic),
      on(mic),
    ]),
  ],
})
