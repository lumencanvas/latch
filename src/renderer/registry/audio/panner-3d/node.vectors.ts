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
    // The panner is made at once (passing nothing until there's audio); its model, rolloff and
    // distance set when they differ (models other than equalpower are HRTF), its position each
    // time it moves; another source rewires it; unwired it's let go of; Stop and Play.
    story({ x: 0, y: 0, z: -1, model: 'HRTF', rolloff: 1, refDistance: 1 }, [
      {},
      { inputs: { audio: mic } },
      { inputs: { audio: mic, x: 2, y: 1 } },
      { inputs: { audio: mic }, controls: { model: 'equalpower', rolloff: 2 } },
      { inputs: { audio: mic, z: 'far' }, controls: { model: 'foo', rolloff: -1, refDistance: 0 } },
      { inputs: { audio: synth, x: -3 } },
      { inputs: { audio: 0 } },
      { inputs: { audio: synth }, stop: true },
      { inputs: { audio: synth } },
    ]),
    story({}, [{ inputs: { audio: mic } }, { inputs: { audio: 'mic' } }]),
  ],
})
