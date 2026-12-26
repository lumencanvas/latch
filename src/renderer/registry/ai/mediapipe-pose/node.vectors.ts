/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): a camera's
 * `<video>` on its input (`{ $video: [w, h] }`, tests/helpers/fakeCamera.ts) and the fake MediaPipe
 * service (tests/helpers/fakeMediaPipe.ts), whose pose model loads in the frame that first looks
 * and finds the bodies a story puts in front of the camera, in the order it lists them.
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

// Two people, and someone MediaPipe also finds a second time, on top of the first.
const A: Body = [0.3, 0.55, 0.25]
const B: Body = [0.7, 0.5, 0.2]
const C: Body = [0.5, 0.45, 0.15]
const twiceA: Body = [0.31, 0.56, 0.24]
const D: Body = [0.85, 0.6, 0.12]

export default defineVectors({
  net: [
    // One person, the model loading in the first frame. A second comes in: one looked for, so the
    // first listed is the one. Two looked for: both, and People keeps each one's id while
    // MediaPipe swaps them round, while one is gone for a moment, and gives the lowest free id
    // to someone back after more than a second. A body found twice counts once; nobody; back.
    story([
      on(cam, { net: sees(A) }),
      ...times(2, on(cam)),
      ...times(2, on(cam, { net: sees(A, B) })),
      ...times(3, on(cam, { controls: { maxPeople: 2 } })),
      ...times(2, on(cam, { net: sees(B, A) })),
      ...times(3, on(cam, { net: sees(B) })),
      ...times(2, on(cam, { net: sees(A, B) })),
      ...times(12, on(cam, { net: sees(B) })),
      ...times(2, on(cam, { net: sees(B, A) })),
      ...times(2, on(cam, { controls: { maxPeople: 3 }, net: sees(A, twiceA, B) })),
      ...times(3, on(cam, { net: sees() })),
      ...times(2, on(cam, { net: sees(C, A) })),
    ]),
    // Several people looked for: a look comes at most 15 times a second and waits for a new
    // camera frame, so at 60 frames a second three in four frames keep the last look, at 20 every
    // other one, and at 10 with a camera of 5 frames a second, every other one too. One person is
    // looked for on every frame.
    story([
      on(cam, { controls: { maxPeople: 3 }, net: sees(A, B, C), dt: 1 / 60 }),
      ...times(24, on(cam, { controls: { maxPeople: 3 }, dt: 1 / 60 })),
      ...times(6, on(cam, { controls: { maxPeople: 3 }, dt: 0.05 })),
      on(cam, { controls: { maxPeople: 3 }, net: [{ camFps: 5 }], dt: 0.1 }),
      ...times(6, on(cam, { controls: { maxPeople: 3 }, dt: 0.1 })),
      ...times(4, on(cam, { controls: { maxPeople: 1 }, dt: 1 / 60 })),
    ]),
    // Someone new while another is gone for a moment: the newcomer takes an id nobody holds, not
    // the one kept for whoever just went. Fewer people looked for: the ids past it go, so the one
    // still found takes the first.
    story([
      ...times(2, on(cam, { controls: { maxPeople: 3 }, net: sees(A, B) })),
      ...times(2, on(cam, { controls: { maxPeople: 3 }, net: sees(B, D) })),
      ...times(3, on(cam, { controls: { maxPeople: 1 }, net: sees(D, B) })),
    ]),
    // Max People as given: 0 and below are 1, past 6 is 6, halves round, strings count, and
    // nonsense is 1.
    story([
      on(cam, { net: sees(A, B, C, [0.15, 0.6, 0.12]) }),
      ...[0, '3', 7, 'x', 2.5, -1, null, true, '6', 1].flatMap((maxPeople) => times(2, on(cam, { controls: { maxPeople } }))),
    ]),
    // Turned off and on (what it last found stays on Landmarks; the joints don't); unwired;
    // something that isn't a video (MediaPipe throws, nothing is found); back.
    story([
      on(cam, { net: sees(A) }),
      on(cam),
      ...times(2, on(cam, { controls: { enabled: false } })),
      on(cam, { controls: { enabled: 0 } }),
      ...times(2, on(cam, { controls: { enabled: true } })),
      ...times(2, on(null)),
      ...times(2, on(5)),
      ...times(2, on('video')),
      ...times(2, on({ a: 1 })),
      ...times(2, on(cam)),
    ]),
    // The model won't load: each frame tries again and says why, until one loads.
    story([
      on(cam, { net: [{ mpLoadFail: 'Failed to fetch' }, ...sees(A)] }),
      ...times(3, on(cam)),
      on(cam, { controls: { maxPeople: 2 } }),
      on(cam, { net: [{ mpLoadFail: null }] }),
      ...times(3, on(cam)),
    ]),
    // Stop and Play: the people tracked are forgotten and the service keeps its model.
    story([
      on(cam, { controls: { maxPeople: 2 }, net: sees(A, B) }),
      ...times(2, on(cam, { controls: { maxPeople: 2 } })),
      on(cam, { controls: { maxPeople: 2 }, stop: true, net: sees(B, A) }),
      ...times(3, on(cam, { controls: { maxPeople: 2 } })),
    ]),
  ],
})
