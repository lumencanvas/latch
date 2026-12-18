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
    // No audio: no reduction. The ratio held to 1–20 (0 or not a number is 1), the rest as given;
    // the gain reduction read each frame (here the fake's noise); Stop and Play.
    story({ threshold: -18, ratio: 6, attack: 0.01, release: 0.2, knee: 20 }, [
      {},
      { inputs: { audio: mic } },
      { inputs: { audio: mic } },
      { inputs: { audio: mic, threshold: -30 }, controls: { ratio: 50 } },
      { inputs: { audio: mic, threshold: '-6' }, controls: { ratio: 0, attack: '0.1' } },
      { inputs: { audio: synth }, controls: { ratio: 'x', knee: null, release: null, attack: null } },
      { inputs: { audio: 0 } },
      { inputs: { audio: synth }, stop: true },
      { inputs: { audio: synth } },
    ]),
    story({}, [{ inputs: { audio: mic } }, { inputs: { audio: 'synth' } }]),
  ],
})
