/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). The run is
 * timed on `performance.now()`, the frame's time here. Its result leaves through `_controlUpdates`,
 * which no story applies, so the saved calibration is also given as a control. No video is wired:
 * the tongue reading isn't read natively.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Shape = Record<string, unknown>
type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown> }

/** Frames `dt` apart from 1 s, controls and inputs carried over (triggers only on their frame). */
const story = (controls: Record<string, unknown>, frames: Frame[], dt = 0.2): Step[] => {
  let now = { ...controls }
  let ins: Record<string, unknown> = {}
  let t = 1 - dt
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    ins = { ...ins, start: false, ...f.inputs }
    t = Math.round((t + dt) * 1e6) / 1e6
    return { inputs: ins, controls: now, t, perfNow: t * 1000 }
  })
}

const pair = (o: Record<string, number>, pairs: Record<string, number> = {}): Shape => {
  const out: Shape = { ...o }
  for (const [k, v] of Object.entries(pairs)) { out[`${k}Left`] = v; out[`${k}Right`] = v }
  return out
}
/** Each step's mouth, as MediaPipe's blendshapes. */
const SHAPES: Record<string, Shape> = {
  rest: pair({ jawOpen: 0.01, mouthClose: 0.2 }, { mouthPress: 0.1, mouthSmile: 0.05 }),
  'ɑ': pair({ jawOpen: 0.62, mouthFunnel: 0.05 }, { mouthLowerDown: 0.3, mouthStretch: 0.1, mouthUpperUp: 0.12 }),
  i: pair({ jawOpen: 0.1 }, { mouthSmile: 0.6, mouthStretch: 0.3, mouthUpperUp: 0.2, mouthLowerDown: 0.1 }),
  u: pair({ jawOpen: 0.08, mouthPucker: 0.7, mouthFunnel: 0.4 }),
  o: pair({ jawOpen: 0.3, mouthPucker: 0.5, mouthFunnel: 0.5 }, { mouthLowerDown: 0.1, mouthUpperUp: 0.05 }),
  'ɛ': pair({ jawOpen: 0.35 }, { mouthSmile: 0.3, mouthStretch: 0.2, mouthUpperUp: 0.1, mouthLowerDown: 0.2 }),
}
const STEPS = ['rest', 'ɑ', 'i', 'u', 'o', 'ɛ']

/** A face mesh: 468 points, the cheeks 0.4 apart, the inner lips `gap` and the mouth's corners `width` of that. */
const mesh = (gap: number, width: number) => {
  const pts = Array.from({ length: 468 }, (_, i) => ({ x: 0.3 + (i % 20) * 0.02, y: 0.3 + Math.floor(i / 20) * 0.01 }))
  pts[234] = { x: 0.3, y: 0.5 }
  pts[454] = { x: 0.7, y: 0.5 }
  pts[61] = { x: 0.5 - width * 0.2, y: 0.62 }
  pts[291] = { x: 0.5 + width * 0.2, y: 0.62 }
  pts[13] = { x: 0.5, y: 0.6 - gap * 0.2 }
  pts[14] = { x: 0.5, y: 0.6 + gap * 0.2 }
  return pts
}
const MESH: Record<string, ReturnType<typeof mesh>> = { rest: mesh(0.01, 0.5), 'ɑ': mesh(0.12, 0.48), i: mesh(0.03, 0.62) }

/**
 * A whole run's frames, the mouth each frame showing the step the node is on (its timing stepped
 * alongside: ready 1.2 s, then `hold`, again while fewer than five faces were seen). `lost(step, k)`
 * hides the face on a hold's k-th frame. Landmarks come with the steps that have a mesh.
 */
const run = (t0: number, dt: number, hold: number, lost: (step: string, k: number) => boolean = () => false): Frame[] => {
  const frames: Frame[] = []
  let [step, holding, phaseAt, seen, k, now] = [0, false, t0, 0, 0, t0]
  while (step < STEPS.length) {
    const id = STEPS[step]
    const hidden = holding && lost(id, k++)
    frames.push({ inputs: { blendshapes: hidden ? {} : SHAPES[id], landmarks: MESH[id] ?? null } })
    const t = now - phaseAt
    if (!holding) {
      if (t >= 1.2) { holding = true; phaseAt = now; seen = 0; k = 0 }
    } else {
      if (!hidden) seen++
      if (t >= hold) {
        if (seen < 5) phaseAt = now
        else { step++; holding = false; phaseAt = now }
      }
    }
    now = Math.round((now + dt) * 1e6) / 1e6
  }
  return frames
}

/** A run's frames, its first switching Calibrate Now on. */
const begun = (frames: Frame[]): Frame[] => [{ ...frames[0], controls: { calibrate: true } }, ...frames.slice(1)]

const CAL = {
  version: 1,
  rest: { jaw: 0, pucker: 0, funnel: 0, smile: 0.05, press: 0.1, lipGap: 0.01, width: 0.5 },
  vowels: { 'ɑ': { jaw: 0.6, lipGap: 0.12 }, i: { smile: 0.6 }, u: { pucker: 0.7 } },
  scale: { jaw: 0.2, pucker: 0.25, smile: 0.2, lipGap: 0.04 },
}

export default defineVectors({
  net: [
    // Not calibrated; Calibrate Now on (the run starts at 1.2 s): each shape got ready for and
    // held, the face lost for a while on OO (held again), Record Tongue on with no video; done (its
    // calibration out, the control switched off); then the run's result not saved back (the
    // control still empty): not calibrated again.
    story({ holdSeconds: 1, readTongue: true }, [
      {}, ...begun(run(1.2, 0.2, 1, (step, k) => step === 'u' && k < 3)),
      { controls: { calibrate: false } }, {},
    ]),
    // Saved: calibrated, its calibration out. Start pulsed: the run, Calibrate Now turned on while
    // it runs (no restart), then off (cancelled). A hold with no face (LOOK AT THE CAMERA). Saved
    // as bad JSON, a version 2, vowels null (typeof object: taken), blank.
    story({ saved: JSON.stringify(CAL), holdSeconds: 0.8 }, [
      {}, { inputs: { start: true } }, {}, { controls: { calibrate: true } }, {}, {}, {}, {},
      { inputs: { blendshapes: SHAPES.rest } }, {}, {}, { controls: { calibrate: false } }, {},
      { inputs: { start: true, blendshapes: {} } }, {}, {}, {}, {}, {}, {}, {}, {}, {},
      { controls: { saved: '{not json' } }, { controls: { saved: JSON.stringify({ ...CAL, version: 2 }) } },
      { controls: { saved: JSON.stringify({ ...CAL, vowels: null }) } }, { controls: { saved: '  ' } },
    ]),
  ],
})
