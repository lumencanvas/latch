/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): a camera's
 * `<video>` on its input (`{ $video: [w, h] }`, tests/helpers/fakeCamera.ts) and the fake MediaPipe
 * service (tests/helpers/fakeMediaPipe.ts), whose object model loads in the frame that first looks
 * and finds each body a story puts in front of the camera (`person`) and what the first three hold
 * (a cell phone, a cup, a book), the surest first.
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
const C: Body = [0.5, 0.45, 0.1]
const D: Body = [0.85, 0.6, 0.15]

export default defineVectors({
  net: [
    // One person, then four (three holding something), swaying with the camera's clock; nobody.
    story([
      on(cam, { net: sees(A) }),
      ...times(4, on(cam, { dt: 0.5 })),
      ...times(6, on(cam, { net: sees(A, B, C, D), dt: 0.5 })),
      ...times(2, on(cam, { net: sees() })),
      on(cam, { net: sees(B) }),
    ]),
    // How sure, how many and which: thresholds that take some, all or none (and values that
    // compare as numbers or not at all); counts past the end, from the end, none, fractions and
    // text; labels in any case and spacing, ones it never finds, empty entries, and a filter that
    // isn't text (it throws while there's something to filter).
    story([
      on(cam, { net: sees(A, B, C, D) }),
      ...[0, 0.75, 0.9, 1.1, '0.8', 'x', true, null].map((minConfidence) => on(cam, { controls: { minConfidence } })),
      ...[2, 0, -1, -10, 2.7, '3', 'x', null, Infinity, 10].map((maxResults) => on(cam, { controls: { maxResults } })),
      ...[' Person ', 'CUP, book', 'cup,,', 'dog', ',', 'cell phone', 5, null, ''].map((labelFilter) => on(cam, { controls: { labelFilter } })),
      on(cam, { controls: { labelFilter: 5 }, net: sees() }),
      on(cam, { controls: { labelFilter: '' }, net: sees(B) }),
    ]),
    // Turned off and on (what it found is held); nobody (forgotten, so off holds nothing); back;
    // unwired; something that isn't a video (nothing found); back.
    story([
      on(cam, { net: sees(A, B) }),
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
