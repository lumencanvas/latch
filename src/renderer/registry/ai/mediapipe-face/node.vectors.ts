/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): a camera's
 * `<video>` on its input (`{ $video: [w, h] }`, tests/helpers/fakeCamera.ts) and the fake MediaPipe
 * service (tests/helpers/fakeMediaPipe.ts), whose face model loads in the frame that first looks
 * and finds the face of the first body a story puts in front of the camera. The head turns, the
 * eyes blink and the mouth smiles with the camera's clock.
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

export default defineVectors({
  net: [
    // One face, the model loading in the first frame; then six seconds of it, the head turning
    // and the eyes blinking twice; two people, the first listed being the face found.
    story([
      on(cam, { net: sees(A) }),
      ...times(5, on(cam)),
      ...times(22, on(cam, { dt: 0.25 })),
      ...times(3, on(cam, { net: sees(B, A) })),
    ]),
    // Turned off and on (what it last found is held); nobody (forgotten, so off holds nothing);
    // back; unwired; something that isn't a video (nothing found); back.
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
