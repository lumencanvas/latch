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
    // Four strips made at once; each source wired to its strip, swapped, unwired; each strip's
    // level in dB (silent muted, or not soloed when one is), pan within ±1, its meter read 0–1;
    // the master never below 0; Stop frees it all, Play makes it again.
    story({ level_a: 0.8, level_b: 1.2, pan_b: -0.5 }, [
      {},
      { inputs: { a: mic, b: synth } },
      { inputs: { a: mic, b: synth }, controls: { mute_a: true } },
      { inputs: { a: mic, b: synth }, controls: { mute_a: false, solo_b: true } },
      { inputs: { a: mic, b: synth }, controls: { solo_a: true, pan_a: 2, master: -1 } },
      { inputs: { a: synth, b: synth, c: 0 }, controls: { solo_a: false, solo_b: false, level_a: 0, level_c: 'x', master: 1.4 } },
      { inputs: { a: null, b: synth }, controls: { level_b: 0.00009, pan_b: 'left' } },
      { inputs: { b: synth, d: mic }, stop: true },
      { inputs: { b: synth, d: mic } },
    ]),
    // What isn't an audio node throws, the channels before it done.
    story({}, [{ inputs: { a: mic, b: synth } }, { inputs: { a: mic, b: 4 } }]),
  ],
})
