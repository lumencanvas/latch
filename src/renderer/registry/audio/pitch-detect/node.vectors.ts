/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio (tests/helpers/fakeAudio.ts), whose analyser reads a `saw:` source's sawtooths
 * by the clock, noise from any other source, and silence from a `silence…` one.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; stop?: boolean; dt?: number }

/** Frames `dt` apart (0.05 s unless one says), controls carried over. */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let now = { ...controls }
  let t = 1
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    const dt = f.dt ?? 0.05
    t = Math.round((t + dt) * 1e6) / 1e6
    return { inputs: f.inputs ?? {}, controls: now, stop: f.stop, dt, t }
  })
}

const on = (audio: unknown, controls?: Record<string, unknown>, more: Frame = {}): Frame => ({ inputs: { audio }, controls, ...more })
const a440 = { $audio: 'saw:440' }
const a220 = { $audio: 'saw:220' }
const silence = { $audio: 'silence' }
const mic = { $audio: 'mic' }

export default defineVectors({
  net: [
    // A sawtooth's pitch, held 0.15 s through silence and then dropped (0.05 s frames: the third
    // is just past it); another note, the input swapped and back; noise; the range closing on it.
    story({ minFreq: 50, maxFreq: 2000 }, [
      on(a440),
      on(a440),
      on(silence),
      on(silence),
      on(silence),
      on(silence),
      on(a220),
      on(a440),
      on({ $audio: 'saw:110' }),
      on({ $audio: 'saw:1000' }),
      on({ $audio: 'saw:3000' }),
      on({ $audio: 'saw:262+330+392' }),
      on(mic),
      on(a440, { minFreq: 500 }),
      on(a440, { minFreq: 50, maxFreq: 300 }),
      on(a440, { maxFreq: 0 }),
      on(a440, { maxFreq: 'abc' }),
      on(a440, { maxFreq: '1500', minFreq: [100] }),
      on(a440, { minFreq: null, maxFreq: null }),
    ]),
    // Held through a dropout with no frame time (`deltaTime || 1/60`), then a long one; unplugged
    // (nothing wired keeps the analyser) and plugged back; something that isn't audio; Stop.
    story({}, [
      on(a220),
      on(silence, {}, { dt: 0 }),
      on(silence, {}, { dt: 0 }),
      on(silence, {}, { dt: 0.2 }),
      on(a220),
      on(null),
      on(a220),
      on('A'),
      on(a440),
      on(a440, {}, { stop: true }),
      on(a440),
    ]),
  ],
})
