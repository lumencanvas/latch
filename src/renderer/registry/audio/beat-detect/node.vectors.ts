/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): on the
 * fake audio (tests/helpers/fakeAudio.ts), whose FFT reads noise from what feeds it (so the bass's
 * energy jumps about), or silence from a `silence…` source.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { audio?: unknown; controls?: Record<string, unknown>; ms?: number; stop?: boolean }

/** Frames `ms` apart on the clock (100 unless one says), controls carried over. */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let now = { ...controls }
  let clock = 1000
  return frames.map((f, i) => {
    now = { ...now, ...f.controls }
    clock += f.ms ?? 100
    return { inputs: { audio: 'audio' in f ? f.audio : { $audio: 'mic' } }, controls: now, stop: f.stop, t: 1 + i * 0.1, perfNow: clock }
  })
}

const run = (n: number, frame: Frame = {}): Frame[] => Array.from({ length: n }, () => frame)

export default defineVectors({
  net: [
    // Touchy (sensitivity 1, 50 ms apart at least): beats every frame or two, so the tempo runs
    // over 200 and is halved, past ten beats the oldest dropped; a 2.5 s gap starts it afresh.
    story({ sensitivity: 1, minInterval: 50, decayRate: 0.9 }, [...run(30), { ms: 2500 }, ...run(6)]),
    // Slow beats (a long minimum, beats over a second apart: under 60, doubled); silence is no
    // energy, the threshold decaying; then a quicker source.
    story({ sensitivity: 1.05, minInterval: 1100, decayRate: 0.8 }, [
      ...run(30, { ms: 400 }),
      ...run(4, { audio: { $audio: 'silence' } }),
      ...run(4, { audio: { $audio: 'synth' }, controls: { minInterval: 0 } }),
    ]),
    // Controls as JS coerces them: strings, an array, junk (NaN: no beat), null (the default);
    // unwired; Stop forgets the state.
    story({ sensitivity: '1.1', minInterval: '80', decayRate: [0.85] }, [
      ...run(6),
      ...run(3, { controls: { sensitivity: 'loud' } }),
      ...run(3, { controls: { sensitivity: null, minInterval: {}, decayRate: '0.7' } }),
      ...run(3, { controls: { minInterval: true } }),
      { audio: null },
      { audio: 0 },
      { stop: true },
      ...run(4),
    ]),
    // What isn't an audio node throws once the FFT's made, after letting go of the last input.
    story({}, [{}, { audio: 7 }]),
    story({}, [{ audio: 'mic' }]),
  ],
})
