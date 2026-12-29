/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): a camera's
 * `<video>` on its input (`{ $video: [w, h] }`, tests/helpers/fakeCamera.ts) and the fake MediaPipe
 * service (tests/helpers/fakeMediaPipe.ts), whose selfie segmenter loads in the frame that first
 * looks and masks the bodies a story puts in front of the camera (a handle, `mp-mask#<n>`; the
 * look logs the mask's hash).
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
const small = { $video: [96, 64] }

export default defineVectors({
  net: [
    // One person, then two, swaying with the camera's clock; nobody (a mask with nobody on it);
    // a smaller video.
    story([
      on(small, { net: sees(A) }),
      ...times(3, on(small, { dt: 0.5 })),
      ...times(2, on(small, { net: sees(A, B) })),
      on(small, { net: sees() }),
      on(cam, { net: sees(B) }),
    ]),
    // Turned off and on (the mask last made is held); unwired; something that isn't a video
    // (nothing made, forgotten); back.
    story([
      on(small, { net: sees(A) }),
      on(small),
      ...times(2, on(small, { controls: { enabled: false } })),
      on(small, { controls: { enabled: 0 } }),
      ...times(2, on(small, { controls: { enabled: true } })),
      ...times(2, on(null)),
      on(5),
      on({ a: 1 }),
      on(small, { controls: { enabled: false } }),
      ...times(2, on(small, { controls: { enabled: true } })),
    ]),
    // The model won't load: each frame tries again and says why, until one loads.
    story([
      on(small, { net: [{ mpLoadFail: 'Failed to fetch' }, ...sees(A)] }),
      ...times(2, on(small)),
      on(small, { net: [{ mpLoadFail: null }] }),
      ...times(2, on(small)),
    ]),
    // Stop and Play: what it made is forgotten and the service keeps its model.
    story([
      on(small, { net: sees(A) }),
      on(small),
      on(small, { stop: true, controls: { enabled: false } }),
      ...times(2, on(small, { controls: { enabled: true } })),
    ]),
  ],
})
