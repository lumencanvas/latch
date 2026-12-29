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
    // The three bands made and chained on the first audio, each band's settings written when they
    // change (as given); another source rewires the first band; Stop frees the bands.
    story({ freq1: 120, gain1: 3, q1: 0.7 }, [
      {},
      { inputs: { audio: mic } },
      { inputs: { audio: mic } },
      { inputs: { audio: mic }, controls: { freq2: 2000, gain3: -6 } },
      { inputs: { audio: mic }, controls: { q3: '2', gain1: NaN } },
      { inputs: { audio: synth }, controls: { freq1: null, gain1: null } },
      { inputs: { audio: null } },
      { inputs: { audio: synth }, stop: true },
      { inputs: { audio: mic } },
    ]),
    // What isn't an audio node throws, after the bands are set and the last input let go.
    story({}, [{ inputs: { audio: mic } }, { inputs: { audio: 7 } }, { inputs: { audio: 7 } }]),
  ],
})
