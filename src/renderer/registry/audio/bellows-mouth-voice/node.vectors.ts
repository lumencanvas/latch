/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio (tests/helpers/fakeAudio.ts), where the real bellowsjs main thread and
 * bellows-voice's Singer post their kernel messages and LATCH's graph is logged. Consonant onsets
 * are timed on `performance.now()`, the frame's time here. The tongue reading draws the open
 * mouth from a camera's `<video>` (`{ $video: [w, h] }`) onto a small canvas (fakeCanvas.ts) and
 * reads it back, noise (fakeGfx.ts `canvasRead`), then tests its pixels inside the inner lips
 * (`Path2D`, `isPointInPath`).
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; wired?: string[]; stop?: boolean; t?: number; net?: NetEvent[] }

/** Frames 0.1 s apart from 1 s (unless one says its time), controls and inputs carried over. */
const story = (controls: Record<string, unknown>, frames: Frame[], wired: string[] = ['audio']): Step[] => {
  let now = { ...controls }
  let ins: Record<string, unknown> = {}
  let t = 0.9
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    ins = { ...ins, ...f.inputs }
    t = f.t ?? Math.round((t + 0.1) * 1e6) / 1e6
    return { inputs: ins, controls: now, wired: f.wired ?? wired, stop: f.stop, t, perfNow: t * 1000, net: f.net }
  })
}

/** Blendshapes, MediaPipe's names; `pair` sets a Left and a Right. */
const shapes = (o: Record<string, number>, pairs: Record<string, number> = {}) => {
  const out: Record<string, number> = { jawOpen: 0, ...o }
  for (const [k, v] of Object.entries(pairs)) { out[`${k}Left`] = v; out[`${k}Right`] = v }
  return out
}
const face = (o: Record<string, number>, pairs?: Record<string, number>): Frame => ({ inputs: { blendshapes: shapes(o, pairs) } })

type Pt = { x: number; y: number; z: number } | null
/** A face mesh: 468 points, the cheeks 0.4 apart, the inner lips `gap` and the mouth's corners `width` of that. */
const mesh = (gap: number, width: number, broken = false): Pt[] => {
  const pts: Pt[] = Array.from({ length: 468 }, (_, i) => ({ x: 0.3 + (i % 20) * 0.02, y: 0.3 + Math.floor(i / 20) * 0.01, z: 0 }))
  pts[234] = { x: 0.3, y: 0.5, z: 0 }
  pts[454] = { x: 0.7, y: 0.5, z: 0 }
  pts[61] = { x: 0.5 - width * 0.2, y: 0.62, z: 0 }
  pts[291] = { x: 0.5 + width * 0.2, y: 0.62, z: 0 }
  pts[13] = { x: 0.5, y: 0.6 - gap * 0.2, z: 0 }
  pts[14] = { x: 0.5, y: 0.6 + gap * 0.2, z: 0.01 }
  if (broken) pts[13] = null
  return pts
}

/** MediaPipe's inner lips, from the left corner over the top lip and back under the bottom one. */
const RING = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95]
/** `mesh(gap, width)` with the inner lips an oval `gap` tall and 0.8 × `width` wide, centred `at`. */
const open = (gap: number, width: number, at: [number, number] = [0.5, 0.6]): Pt[] => {
  const pts = mesh(gap, width)
  RING.forEach((k, i) => {
    const a = i <= 10 ? Math.PI * (1 - i / 10) : -Math.PI * ((i - 10) / 10)
    pts[k] = { x: at[0] + width * 0.16 * Math.cos(a), y: at[1] - gap * 0.2 * Math.sin(a), z: 0 }
  })
  return pts
}
/** `open(…)` with one of the ring's points changed. */
const marred = (k: number, p: unknown): unknown[] => Object.assign([...open(0.12, 0.5)], { [k]: p })
const cam = { $video: [640, 480] }

/** A calibration as Mouth Calibrate writes one: the resting mouth, five vowels and each feature's spread. */
const CAL = {
  version: 1,
  rest: { jaw: 0, pucker: 0, funnel: 0, smile: 0.05, stretch: 0, upperUp: 0, lowerDown: 0, press: 0.1, puff: 0, rollLower: 0, lipGap: 0.01, width: 0.5 },
  vowels: {
    'ɑ': { jaw: 0.6, pucker: 0, funnel: 0.05, smile: 0.05, stretch: 0.1, upperUp: 0.1, lowerDown: 0.3, press: 0, puff: 0, rollLower: 0, lipGap: 0.12, width: 0.48 },
    i: { jaw: 0.1, pucker: 0, funnel: 0, smile: 0.6, stretch: 0.3, upperUp: 0.2, lowerDown: 0.1, press: 0, puff: 0, rollLower: 0, lipGap: 0.03, width: 0.62 },
    u: { jaw: 0.1, pucker: 0.7, funnel: 0.4, smile: 0, stretch: 0, upperUp: 0, lowerDown: 0, press: 0, puff: 0, rollLower: 0, lipGap: 0.02, width: 0.38 },
    o: { jaw: 0.3, pucker: 0.5, funnel: 0.5, smile: 0, stretch: 0, upperUp: 0.05, lowerDown: 0.1, press: 0, puff: 0, rollLower: 0, lipGap: 0.06, width: 0.42 },
    'ɛ': { jaw: 0.35, pucker: 0, funnel: 0, smile: 0.3, stretch: 0.2, upperUp: 0.1, lowerDown: 0.2, press: 0, puff: 0, rollLower: 0, lipGap: 0.07, width: 0.55 },
  },
  scale: { jaw: 0.2, pucker: 0.25, funnel: 0.2, smile: 0.2, stretch: 0.1, upperUp: 0.07, lowerDown: 0.1, press: 0.04, puff: 0.02, rollLower: 0.02, lipGap: 0.04, width: 0.08 },
}
/** Two vowels only, and a feature only the scale has. */
const CAL_SMALL = {
  version: 1,
  rest: CAL.rest,
  vowels: { i: CAL.vowels.i, u: CAL.vowels.u },
  scale: { ...CAL.scale, tongueUp: 0.1 },
}

export default defineVectors({
  net: [
    // Blendshapes alone: a closed mouth as the voice loads, ah (a new note bends it), ee, a hum,
    // ah after the hum (b, shown for 350 ms), lips shut, a puff then ah (p), oo opening fast (w),
    // oo barely opening (no w), v, sh, th, a close call kept (hysteresis), consonants off, a drone
    // while the face shows, the face lost, the Gate in charge, the Gate taken away (the mouth in
    // charge again); Stop.
    story({}, [
      face({}), face({ jawOpen: 0.6 }), { inputs: { blendshapes: shapes({ jawOpen: 0.6 }), note: 64.4 } },
      face({ jawOpen: 0.05 }, { mouthSmile: 0.6 }), face({ mouthClose: 0.6 }), face({ jawOpen: 0.5 }),
      face({ jawOpen: 0.5 }), face({ jawOpen: 0.5 }), face({ jawOpen: 0.5 }), face({ jawOpen: 0.5 }),
      face({}), face({ mouthClose: 0.6, cheekPuff: 0.5 }), face({ jawOpen: 0.6 }),
      face({ mouthPucker: 0.8 }), face({ jawOpen: 0.6 }), face({ mouthPucker: 0.8 }), face({ jawOpen: 0.05 }, { mouthSmile: 0.6 }),
      face({ jawOpen: 0.1, mouthRollLower: 0.6 }), face({ jawOpen: 0.15, mouthPucker: 0.5 }, { mouthUpperUp: 0.3 }),
      face({ jawOpen: 0.2, tongueOut: 0.6 }),
      face({ jawOpen: 0.3 }, { mouthSmile: 0.15 }), face({ jawOpen: 0.3 }, { mouthSmile: 0.18 }), face({ jawOpen: 0.3 }, { mouthSmile: 0.3 }),
      { ...face({ mouthClose: 0.6 }), controls: { consonants: false } }, face({ mouthClose: 0.6, cheekPuff: 0.5 }), face({ jawOpen: 0.6, mouthRollLower: 0.6 }),
      { ...face({}), controls: { consonants: true, voicing: 'face' } }, { inputs: { blendshapes: {} } },
      { ...face({}), controls: { voicing: 'gate' }, inputs: { gate: true } }, { inputs: { gate: false } },
      { controls: { voicing: 'open' }, inputs: { blendshapes: shapes({ jawOpen: 0.6 }), gate: undefined } }, face({ jawOpen: 0.6 }, { mouthLowerDown: 0.4 }),
      { stop: true }, face({ jawOpen: 0.6 }), face({ jawOpen: 0.6 }),
    ]),
    // Landmarks: the resting width learned (and drifting while at rest), wider reads as spread,
    // narrower as round, lips parted with the jaw still; a calibration (the person's own vowels,
    // the activity from rest, oo kept on a close call with oh), then as JSON, bad JSON, two vowels
    // only, none; a point missing from the mesh (thrown).
    story({ sensitivity: 1.5, follow: 1, glide: 0.12 }, [
      { inputs: { blendshapes: shapes({}), landmarks: mesh(0, 0.5) } },
      { inputs: { landmarks: mesh(0, 0.51) } }, { inputs: { landmarks: mesh(0.01, 0.6) } }, { inputs: { landmarks: mesh(0.01, 0.4) } },
      { inputs: { landmarks: mesh(0.05, 0.5) } }, { inputs: { landmarks: mesh(0, 0.5) } },
      { inputs: { calibration: CAL, blendshapes: shapes({ jawOpen: 0.55, mouthFunnel: 0.05 }, { mouthLowerDown: 0.3, mouthStretch: 0.1, mouthUpperUp: 0.1 }), landmarks: mesh(0.11, 0.48) } },
      { inputs: { blendshapes: shapes({ jawOpen: 0.1 }, { mouthSmile: 0.55, mouthStretch: 0.3, mouthUpperUp: 0.2, mouthLowerDown: 0.1 }), landmarks: mesh(0.03, 0.61) } },
      { inputs: { blendshapes: shapes({ jawOpen: 0.1, mouthPucker: 0.65, mouthFunnel: 0.4 }), landmarks: mesh(0.02, 0.39) } },
      { inputs: { blendshapes: shapes({ jawOpen: 0.204, mouthPucker: 0.596, mouthFunnel: 0.452 }, { mouthUpperUp: 0.026, mouthLowerDown: 0.052 }), landmarks: mesh(0.0408, 0.4008) } },
      { inputs: { blendshapes: shapes({ jawOpen: 0.32, mouthPucker: 0.3, mouthFunnel: 0.3 }, { mouthLowerDown: 0.1 }), landmarks: mesh(0.06, 0.44) } },
      { inputs: { blendshapes: shapes({}, { mouthPress: 0.1, mouthSmile: 0.05 }), landmarks: mesh(0.01, 0.5) } },
      { inputs: { calibration: JSON.stringify(CAL), blendshapes: shapes({ jawOpen: 0.35 }, { mouthSmile: 0.3, mouthStretch: 0.2 }), landmarks: mesh(0.07, 0.55) } },
      { inputs: { calibration: '{not json' } }, { inputs: { calibration: CAL_SMALL } }, { inputs: { calibration: '  ' } },
      { inputs: { calibration: { ...CAL, version: 2 } } },
      { inputs: { landmarks: mesh(0.05, 0.5, true) } }, { inputs: { landmarks: mesh(0.05, 0.5) } },
    ]),
    // The tongue read from the video: an open mouth (the probe canvas made at the first read), wider,
    // elsewhere; lips nearly shut (not read); a mouth too narrow, or too short on a small video, to
    // read; Read Tongue off; no video, a number, a texture (read back first); a ring point without
    // x (nothing inside); calibrated, the tongue a feature; Stop (the probe is kept); a ring point
    // missing (thrown).
    story({ readTongue: true, follow: 1 }, [
      { inputs: { blendshapes: shapes({ jawOpen: 0.5 }), landmarks: open(0.12, 0.5), video: cam } },
      { inputs: { landmarks: open(0.15, 0.55) } }, { inputs: { landmarks: open(0.2, 0.6, [0.45, 0.62]) } },
      { inputs: { landmarks: open(0.02, 0.5) } }, { inputs: { landmarks: open(0.12, 0.02) } },
      { inputs: { landmarks: open(0.1, 0.5), video: { $video: [64, 48] } } }, { inputs: { landmarks: open(0.12, 0.5), video: cam } },
      { controls: { readTongue: false } }, { controls: { readTongue: true }, inputs: { video: null } },
      { inputs: { video: 5 } }, { inputs: { video: { $texture: 'cam' } }, net: [{ texture: ['cam', 320, 240] }] }, { inputs: { video: cam } },
      { inputs: { landmarks: marred(81, { y: 0.6, z: 0 }) } },
      { inputs: { landmarks: open(0.12, 0.5), calibration: { ...CAL, scale: { ...CAL.scale, tongueUp: 0.1 }, vowels: { ...CAL.vowels, i: { ...CAL.vowels.i, tongueUp: 0.8 } } } } },
      { inputs: { landmarks: open(0.03, 0.6) } },
      { stop: true }, { inputs: { landmarks: open(0.14, 0.5) } }, { inputs: { landmarks: marred(80, null) } },
    ]),
    // Another story: the module's probe is the one the last made, its size set long ago.
    story({ readTongue: true }, [
      { inputs: { blendshapes: shapes({ jawOpen: 0.5 }), landmarks: open(0.12, 0.5), video: cam } },
      { inputs: { landmarks: open(0.16, 0.52) } },
    ]),
  ],
})
