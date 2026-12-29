/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): a camera's
 * `<video>` on its input (`{ $video: [w, h] }`, tests/helpers/fakeCamera.ts) and the fake MediaPipe
 * service (tests/helpers/fakeMediaPipe.ts), whose gesture model loads in the frame that first
 * looks and finds the first two hands of the bodies a story puts in front of the camera, each
 * body's left then right, each making a canned gesture (a new one every 1.5 s of the camera's
 * clock) it is more or less sure of.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; stop?: boolean; dt?: number; net?: NetEvent[] }
type Body = [number, number, number]

/** Frames `dt` apart (0.1 s unless one says), from 1 s; controls carry on from frame to frame. */
const story = (frames: Frame[]): Step[] => {
  let t = 1
  let controls: Record<string, unknown> = {}
  return frames.map((f) => {
    const dt = f.dt ?? 0.1
    t = Math.round((t + dt) * 1e6) / 1e6
    controls = { ...controls, ...f.controls }
    return { inputs: f.inputs ?? {}, controls, stop: f.stop, dt, t, net: f.net }
  })
}

const cam = { $video: [640, 480] }
const on = (video: unknown, more: Frame = {}): Frame => ({ ...more, inputs: { video } })
const times = (n: number, f: Frame): Frame[] => Array.from({ length: n }, () => f)
const sees = (...bodies: Body[]): NetEvent[] => [{ mpBodies: bodies }]

const A: Body = [0.3, 0.55, 0.25]
const B: Body = [0.7, 0.5, 0.2]
// Small, far from the camera: its fingers too short for some gestures.
const far: Body = [0.5, 0.45, 0.1]

export default defineVectors({
  net: [
    // Two hands, the model loading in the first frame, through every gesture each (some too
    // unsure to count); two people (still two hands, the first's); someone far off.
    story([
      on(cam, { net: sees(A) }),
      ...times(24, on(cam, { dt: 0.5 })),
      ...times(2, on(cam, { net: sees(B, A) })),
      ...times(4, on(cam, { net: sees(far), dt: 0.75 })),
    ]),
    // How sure it must be: nothing, everything, past sure, and values that compare as numbers
    // or not at all.
    story([
      on(cam, { net: sees(A) }),
      ...[0, 0.95, 1.5, '0.6', null, 'x', true, -1, 0.5].flatMap((confidenceThreshold) =>
        times(3, on(cam, { controls: { confidenceThreshold }, dt: 0.5 })),
      ),
    ]),
    // Turned off and on (the landmarks last found are held); nobody (forgotten); back; unwired;
    // something that isn't a video (nothing found); back.
    story([
      on(cam, { net: sees(A) }),
      on(cam),
      ...times(2, on(cam, { controls: { enabled: false } })),
      on(cam, { controls: { enabled: 0 } }),
      ...times(2, on(cam, { controls: { enabled: true } })),
      ...times(2, on(cam, { net: sees() })),
      on(cam, { controls: { enabled: false } }),
      on(cam, { controls: { enabled: true }, net: sees(A) }),
      ...times(2, on(null)),
      on(5),
      on({ a: 1 }),
      ...times(2, on(cam)),
    ]),
    // The model won't load: each frame tries again and says why, until one loads.
    story([
      on(cam, { net: [{ mpLoadFail: 'Failed to fetch' }, ...sees(A)] }),
      ...times(2, on(cam)),
      on(cam, { net: [{ mpLoadFail: null }] }),
      ...times(2, on(cam)),
    ]),
    // Stop and Play: what it found is forgotten and the service keeps its model.
    story([
      on(cam, { net: sees(A) }),
      on(cam),
      on(cam, { stop: true, controls: { enabled: false } }),
      ...times(2, on(cam, { controls: { enabled: true } })),
    ]),
  ],
})
