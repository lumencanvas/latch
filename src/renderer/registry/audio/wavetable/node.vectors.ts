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

const saw = Array.from({ length: 16 }, (_, i) => i / 8 - 1)
const bumpy = saw.map((v, i) => (i === 3 ? v + 0.0005 : v))
const moved = saw.map((v, i) => (i === 3 ? v + 0.01 : v))

export default defineVectors({
  net: [
    // Presets, then a drawn wave (its DFT as a PeriodicWave), redrawn only when a point moves more
    // than 0.001 or the length changes; a wired frequency; back to a preset; Stop and Play.
    story({ preset: 'sine', frequency: 220, volume: 0.5 }, [
      {},
      { controls: { preset: 'square' } },
      { inputs: { frequency: 330 }, controls: { volume: 0.25 } },
      { controls: { preset: 'custom', waveform: saw } },
      { controls: { waveform: bumpy } },
      { controls: { waveform: moved } },
      { controls: { waveform: [...moved, 0.5, -0.5] } },
      { controls: { waveform: [1] } },
      { controls: { preset: 'triangle' } },
      // Back to custom with the wave last drawn: a preset forgot it, so it's drawn again.
      { controls: { preset: 'custom', waveform: [...moved, 0.5, -0.5] } },
      { inputs: { frequency: '440' }, stop: true },
      { controls: { volume: 0 } },
    ]),
    // Odd lengths throw (Float32Array of n / 2 + 1); points that aren't numbers are NaN.
    story({ preset: 'custom', waveform: [0, 1, 0] }, [
      {},
      { controls: { waveform: ['0.5', true, null, [2]] } },
      { controls: { waveform: 'ab' } },
      { controls: { volume: '0.1', frequency: null, preset: 7 } },
      { controls: { volume: [1, 2], preset: NaN } },
    ]),
  ],
})
