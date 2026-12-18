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

export default defineVectors({
  net: [
    // Made and started at once; frequency and detune as wired or set (as given), its waveform set
    // when it differs, the volume held to −96…6 dB (not a number stays NaN); Stop and Play make
    // and start another.
    story({ frequency: 220, waveform: 'square', volume: -12 }, [
      {},
      {},
      { inputs: { frequency: 330, detune: 5 } },
      { inputs: { frequency: '440' }, controls: { waveform: 'sawtooth', volume: 20 } },
      { inputs: { detune: null }, controls: { volume: -300, detune: -7 } },
      { controls: { volume: 'loud', waveform: NaN } },
      { controls: { volume: '3', waveform: null, frequency: null } },
      { controls: { volume: [2] }, stop: true },
      {},
    ]),
  ],
})
