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
    // Decay and pre-delay set only when they differ (`!==`: a NaN is set every frame, a string
    // stays one); wet 0–1; another source swaps the input; Stop and Play.
    story({ decay: 2, preDelay: 0.05, wet: 0.3 }, [
      { inputs: { audio: null } },
      { inputs: { audio: mic } },
      { inputs: { audio: mic } },
      { inputs: { audio: mic }, controls: { decay: 3 } },
      { inputs: { audio: mic }, controls: { preDelay: '0.1', wet: 2 } },
      { inputs: { audio: mic }, controls: { decay: NaN } },
      { inputs: { audio: mic } },
      { inputs: { audio: synth }, controls: { decay: null, preDelay: null, wet: -1 } },
      { inputs: { audio: synth }, stop: true },
      { inputs: { audio: mic } },
    ]),
    story({}, [{ inputs: { audio: mic } }, { inputs: { audio: { connect: true } } }]),
  ],
})
