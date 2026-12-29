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
    // Granted: opened once, a meter and an FFT on it read every frame. Another Source closes it and
    // opens that one; Stop closes it. Turned off (an undeclared Enabled) it hears nothing.
    story({ source: 'default' }, [
      { at: 0 },
      { at: 16 },
      { at: 33, controls: { source: 'usb-mic' } },
      { at: 50 },
      { at: 66, stop: true },
      { at: 83 },
      { at: 100, controls: { enabled: false } },
      { at: 116, controls: { enabled: 0 } },
      { at: 133, controls: { enabled: 'yes', source: '' } },
      { at: 150, controls: { source: null } },
      { at: 166, controls: { source: 5 } },
      { at: 183, controls: { source: 'default' } },
    ]),
    // Long enough for beats: the FFT's noise jumps over what's usual now and then.
    story({ source: 'default' }, Array.from({ length: 40 }, (_, k) => ({ at: 100 * k }))),
    // Refused: asked once, then not again for 3 s; asked again and refused again, the wait starting
    // over; then granted. Another device is asked for at once, refused or not.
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
      { at: 9016, controls: { source: 'usb-mic' } },
      { at: 9033, controls: { source: 'default' }, net: [{ micRefuse: null }] },
      { at: 9050 },
    ]),
  ],
})
