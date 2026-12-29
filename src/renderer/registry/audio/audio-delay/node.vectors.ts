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
    // Made on the first audio with its settings, each written again only when it moves; the
    // time as wired (a string stays one), feedback kept under 1, wet 0–1, anything not a number
    // its default; another source swaps the input; unwired it passes nothing; Stop and Play.
    story({ time: 0.3, feedback: 0.4, wet: 0.6 }, [
      {},
      { inputs: { audio: mic } },
      { inputs: { audio: mic } },
      { inputs: { audio: mic, time: '0.5' }, controls: { feedback: 1.2 } },
      { inputs: { audio: mic, time: null }, controls: { feedback: -1, wet: 'x' } },
      { inputs: { audio: synth }, controls: { feedback: 0, wet: 3, time: null } },
      { inputs: { audio: null } },
      { inputs: { audio: synth }, controls: { feedback: '0.25' }, stop: true },
      { inputs: { audio: synth } },
    ]),
    // What isn't an audio node throws once the delay's made and set, after letting go of the last input.
    story({}, [{ inputs: { audio: mic } }, { inputs: { audio: 9 } }]),
  ],
})
