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
    // The amount (a property: rebuilding the curve) and the mix written only when they change;
    // the mix held to 0–1; the amount as wired; Stop and Play.
    story({ amount: 0.6, wet: 0.8 }, [
      {},
      { inputs: { audio: mic } },
      { inputs: { audio: mic } },
      { inputs: { audio: mic, amount: 0.9 }, controls: { wet: 4 } },
      { inputs: { audio: mic, amount: '1' }, controls: { wet: 'x' } },
      { inputs: { audio: synth, amount: null }, controls: { amount: null, wet: -1 } },
      { inputs: { audio: synth }, stop: true },
      { inputs: { audio: mic } },
    ]),
    story({}, [{ inputs: { audio: mic } }, { inputs: { audio: 3 } }]),
  ],
})
