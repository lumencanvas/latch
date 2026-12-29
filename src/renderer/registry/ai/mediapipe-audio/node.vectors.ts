/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio (tests/helpers/fakeAudio.ts), whose AudioBufferService capture is handed each
 * 2048-frame chunk of its source as the clock passes it (a `saw:` source's sawtooths, noise from
 * any other, silence from a `silence…` one), and the fake MediaPipe service
 * (tests/helpers/fakeMediaPipe.ts), whose model loads before the next frame unless a story says
 * otherwise and scores a few of YAMNet's classes from the samples.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; stop?: boolean; dt?: number; net?: NetEvent[] }

/** Frames `dt` apart (0.1 s unless one says), from 1 s. */
const story = (frames: Frame[]): Step[] => {
  let t = 1
  return frames.map((f) => {
    const dt = f.dt ?? 0.1
    t = Math.round((t + dt) * 1e6) / 1e6
    return { inputs: f.inputs ?? {}, controls: f.controls ?? {}, stop: f.stop, dt, t, net: f.net }
  })
}

const on = (audio: unknown, more: Frame = {}): Frame => ({ ...more, inputs: { audio } })
const times = (n: number, f: Frame): Frame[] => Array.from({ length: n }, () => f)
const tone = { $audio: 'saw:440' }
const chord = { $audio: 'saw:220+330+440' }
const room = { $audio: 'room' }
const silence = { $audio: 'silence' }

export default defineVectors({
  net: [
    // A tone, noise and silence, each classified every half second once the model is in; the
    // first ask loads it. Long frames and short.
    story([
      ...times(14, on(tone)),
      ...times(12, on(room)),
      ...times(8, on(silence)),
      ...times(30, on(chord, { dt: 1 / 60 })),
      ...times(6, on(room, { dt: 0.4 })),
    ]),
    // Max Results, Min Score and the interval as given: strings, 0, past the ends, nonsense.
    story([
      ...times(4, on(room)),
      ...times(3, on(room, { controls: { maxResults: 1, classifyInterval: 100 } })),
      ...times(3, on(room, { controls: { maxResults: 3, scoreThreshold: 0, classifyInterval: 100 } })),
      ...times(3, on(room, { controls: { maxResults: 20, scoreThreshold: 0.5, classifyInterval: '200' } })),
      ...times(3, on(room, { controls: { maxResults: '2', scoreThreshold: 0.99, classifyInterval: 0 } })),
      ...times(3, on(room, { controls: { maxResults: 0, scoreThreshold: '0.4', classifyInterval: 100 } })),
      ...times(3, on(room, { controls: { maxResults: 'x', scoreThreshold: 1, classifyInterval: 'x' } })),
      ...times(3, on(room, { controls: { maxResults: 2.5, scoreThreshold: -1, classifyInterval: null } })),
      ...times(3, on(silence, { controls: { maxResults: 4, scoreThreshold: 0.9, classifyInterval: 100 } })),
    ]),
    // Turned off and on; unwired; something that isn't audio (it keeps listening to what it had);
    // another source; back.
    story([
      ...times(8, on(tone)),
      ...times(3, on(tone, { controls: { enabled: false } })),
      ...times(3, on(tone, { controls: { enabled: 0 } })),
      ...times(6, on(tone)),
      ...times(2, on(null)),
      ...times(6, on(3)),
      ...times(6, on({ a: 1 })),
      ...times(6, on(room)),
      ...times(6, on(tone)),
    ]),
    // The model loads for a while (Loading, the node waiting), and fails to load: the node says
    // why until a load works.
    story([
      on(tone, { net: [{ mpLoadFrames: 4 }] }),
      ...times(8, on(tone)),
      ...times(4, on(room, { controls: { enabled: false } })),
    ]),
    story([
      on(tone, { net: [{ mpLoadFail: 'Failed to fetch' }] }),
      ...times(12, on(tone)),
      on(tone, { net: [{ mpLoadFail: null }] }),
      ...times(10, on(tone)),
    ]),
    // The capture can't start: said, and not tried again for that source; another is.
    story([
      on(tone, { net: [{ captureRefuse: 'NotSupportedError' }] }),
      ...times(4, on(tone)),
      ...times(3, on(room)),
      on(room, { net: [{ captureRefuse: null }] }),
      ...times(3, on(room)),
      ...times(3, on(chord)),
      ...times(8, on(tone)),
    ]),
    // Stop and Play while the model is still loading (its classification lands after Play), and
    // again once classifying; then with a classification asked for in the frame before.
    story([
      on(tone, { net: [{ mpLoadFrames: 2 }] }),
      on(tone),
      on(tone, { stop: true }),
      ...times(8, on(tone)),
      on(tone, { stop: true }),
      ...times(6, on(tone)),
      on(tone, { controls: { classifyInterval: 100 } }),
      on(tone, { controls: { classifyInterval: 100 }, stop: true }),
      ...times(4, on(room, { controls: { classifyInterval: 100 } })),
    ]),
  ],
})
