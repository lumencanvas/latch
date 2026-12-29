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
    // Four filters made on the first audio, each set as the cutoff and resonance move (Q from
    // resonance, as given); drive turned on rewires the input through it, its amount set when it
    // changes; another source while driven lets go of the drive's input; drive off disposes it and
    // wires the input straight in again; Stop frees the four (and a drive).
    story({ cutoff: 800, resonance: 0.2, drive: 0 }, [
      {},
      { inputs: { audio: mic } },
      { inputs: { audio: mic } },
      { inputs: { audio: mic, cutoff: 1500, resonance: '0.5' } },
      { inputs: { audio: mic }, controls: { drive: 0.3 } },
      { inputs: { audio: mic }, controls: { drive: '0.6' } },
      { inputs: { audio: synth } },
      { inputs: { audio: synth }, controls: { drive: 'none' } },
      { inputs: { audio: mic }, controls: { drive: 0.5, resonance: NaN } },
      { inputs: { audio: null } },
      { inputs: { audio: mic }, stop: true },
      { inputs: { audio: mic } },
    ]),
    // Made with its drive on; what isn't an audio node throws after the last input is let go.
    story({ drive: 0.4 }, [{ inputs: { audio: mic } }, { inputs: { audio: 5 } }, { inputs: { audio: synth } }]),
  ],
})
