/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): on the
 * fake audio's microphone (tests/helpers/fakeAudio.ts), granted unless a story refuses it, its
 * meter reading noise.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

type Frame = { at: number; net?: NetEvent[]; controls?: Record<string, unknown>; stop?: boolean }

/** Frames at these clock readings (ms since the story's start), controls carried over. */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let now = { ...controls }
  return frames.map((f, i) => {
    now = { ...now, ...f.controls }
    return { inputs: {}, controls: now, net: f.net, stop: f.stop, t: 1 + i * 0.1, dateNow: 1.8e12 + f.at }
  })
}

export default defineVectors({
  net: [
    // Granted: opened once, a meter on it read every frame; Stop remakes the meter on the same,
    // still open, microphone. Turned off (an undeclared Enabled) it hears nothing.
    story({ source: 'default' }, [
      { at: 0 },
      { at: 16 },
      { at: 33, controls: { source: 'usb-mic' } },
      { at: 50, stop: true },
      { at: 66 },
      { at: 83, controls: { enabled: false } },
      { at: 100, controls: { enabled: 0 } },
      { at: 116, controls: { enabled: 'yes' } },
    ]),
    // Refused: asked once, then not again for 3 s (a refused source lingering, not started); asked
    // again and refused again, the wait starting over; then granted. Last, as the wait is the
    // page's: it would carry into a later story.
    story({ source: 'default' }, [
      { at: 0, net: [{ micRefuse: 'NotAllowedError' }] },
      { at: 1000 },
      { at: 2999 },
      { at: 3000 },
      { at: 4000, net: [{ micRefuse: null }] },
      { at: 5999 },
      { at: 6000 },
      { at: 6016, net: [{ micRefuse: 'NotFoundError' }] },
      { at: 9000 },
    ]),
  ],
})
