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
    // Made at once; attacked on the trigger's rising edges only (held high, once), released on the
    // release input's (the release control, a time, never triggers it); its stages written when
    // they change, as given; its value read each frame; Stop and Play make another.
    story({ attack: 0.05, decay: 0.2, sustain: 0.6, release: 0.5 }, [
      {},
      { inputs: { trigger: true } },
      { inputs: { trigger: true } },
      { inputs: { trigger: false, release: 1 } },
      { inputs: { trigger: 1, release: 1 }, controls: { attack: 0.3 } },
      { inputs: { trigger: 0, release: 0 }, controls: { sustain: '0.9', decay: NaN } },
      { inputs: { trigger: 'go', release: true }, controls: { decay: NaN } },
      { inputs: { trigger: true }, controls: { attack: null, release: null }, stop: true },
      { inputs: { trigger: false } },
      { inputs: { trigger: true } },
    ]),
  ],
})
