/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): on the
 * fake audio (tests/helpers/fakeAudio.ts), which logs the Tone nodes made, wired and set.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; stop?: boolean }

/** Frames 0.1 s apart, inputs as given, controls carried over. */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let now = { ...controls }
  return frames.map((f, i) => {
    now = { ...now, ...f.controls }
    return { inputs: f.inputs ?? {}, controls: now, stop: f.stop, t: 1 + i * 0.1 }
  })
}

const mic = { $audio: 'mic' }
const synth = { $audio: 'synth' }

export default defineVectors({
  net: [
    // Q held to 0.0001–100 (0 or not a number is 0.0001); the type set only when it differs (a
    // NaN every frame); the frequency as wired; Stop and Play.
    story({ frequency: 800, Q: 2, type: 'lowpass' }, [
      { inputs: { audio: null } },
      { inputs: { audio: mic } },
      { inputs: { audio: mic, frequency: 1200 }, controls: { type: 'highpass' } },
      { inputs: { audio: mic, frequency: '300' }, controls: { Q: 0 } },
      { inputs: { audio: mic }, controls: { Q: 500, type: NaN } },
      { inputs: { audio: mic }, controls: { Q: 'sharp' } },
      { inputs: { audio: synth }, controls: { Q: -3, type: null, frequency: null } },
      { inputs: { audio: synth }, stop: true },
      { inputs: { audio: synth } },
    ]),
    story({}, [{ inputs: { audio: { connect: 1 } } }]),
  ],
})
