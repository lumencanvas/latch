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
    // Started once; a colour it knows is switched to (another only made with); the level in dB,
    // silent at 0.0001 and under or when off; Stop stops and frees it, Play starts a new one.
    story({ color: 'white', level: 0.3, gate: true }, [
      {},
      {},
      { controls: { color: 'pink', level: 0.5 } },
      { controls: { color: 'blue' } },
      { controls: { color: 'brown', level: 0.0001 } },
      { controls: { level: 0.00011 } },
      { controls: { level: -2 } },
      { inputs: { gate: false }, controls: { level: 1 } },
      { inputs: { level: 2, gate: true }, stop: true },
      { controls: { color: 'teal' } },
      {},
    ]),
  ],
})
