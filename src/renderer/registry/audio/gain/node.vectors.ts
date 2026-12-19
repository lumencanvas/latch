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
    // Nothing until there's audio; made with the gain as wired or set (as given: a string stays
    // one), written again only when it changes; another source swaps the input; Stop and Play.
    story({ gain: 0.5 }, [
      {},
      { inputs: { audio: mic } },
      { inputs: { audio: mic } },
      { inputs: { audio: mic, gain: 2 } },
      { inputs: { audio: mic, gain: '0.25' } },
      { inputs: { audio: synth, gain: null }, controls: { gain: 0 } },
      { inputs: { audio: 0 } },
      { inputs: { audio: synth }, controls: { gain: NaN }, stop: true },
      { inputs: { audio: synth }, controls: { gain: NaN } },
    ]),
    // What isn't an audio node throws after the last input is let go, and again each frame.
    story({}, [{ inputs: { audio: mic } }, { inputs: { audio: 'mic' } }, { inputs: { audio: 'mic' } }, { inputs: { audio: synth } }]),
  ],
})
