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
    // Bits as wired or set, as given; the mix held to 0–1; another source swaps; Stop and Play.
    story({ bits: 6, wet: 0.5 }, [
      { inputs: { audio: mic } },
      { inputs: { audio: mic } },
      { inputs: { audio: mic, bits: 2 } },
      { inputs: { audio: mic, bits: '8' }, controls: { wet: 2 } },
      { inputs: { audio: synth, bits: null }, controls: { bits: null, wet: 0 } },
      { inputs: { audio: null } },
      { inputs: { audio: synth }, stop: true },
      { inputs: { audio: synth } },
    ]),
    story({}, [{ inputs: { audio: { x: 1 } } }]),
  ],
})
