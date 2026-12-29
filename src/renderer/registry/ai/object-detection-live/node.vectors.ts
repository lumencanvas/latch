/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): live
 * detection of a story texture through the AI service's transformers detector
 * (tests/helpers/fakeAi.ts), which answers boxes made of noise. The drawing and the cadence are
 * YOLO's (its scenarios); these cover what's this node's: a model it doesn't load itself.
 *
 * Every frame's `performance.now()` is scripted (its time, unless a step says).
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }
const TASK = 'object-detection'

/** A story's frames, each `performance.now()` its time unless it says (and no controls unless it says). */
function story(steps: Array<Omit<Step, 'controls'> & Partial<Pick<Step, 'controls'>>>): Step[] {
  return steps.map((s, f) => ({ ...s, controls: s.controls ?? {}, perfNow: s.perfNow ?? (s.t ?? 1 + f * 0.1) * 1000 }))
}

export default defineVectors({
  net: [
    // Not loaded (asked for; the picture passes with no boxes), then downloading (Loading, no
    // error), then loaded: detections when due. Another model that isn't loaded gates it again,
    // the boxes it had still drawn; a model of nothing is YOLOS Tiny.
    story([
      { inputs: { source: cam }, net: [{ texture: ['cam', 48, 36] }] },
      { inputs: { source: cam }, net: [{ aiModel: [TASK, 'Xenova/yolos-tiny', 'loading'] }] },
      { inputs: { source: cam }, controls: { interval: 1, threshold: 0.3 }, net: [{ aiModel: [TASK, 'Xenova/yolos-tiny', 'loaded'] }] },
      { inputs: { source: cam }, controls: { interval: 1 } },
      { inputs: { source: cam }, controls: { interval: 1 } },
      { inputs: { source: cam }, controls: { interval: 1, model: 'Xenova/detr-resnet-50' } },
      { inputs: { source: cam }, controls: { interval: 1, model: 'Xenova/detr-resnet-50' }, net: [{ aiModel: [TASK, '', 'loaded'] }] },
      { inputs: { source: cam }, controls: { interval: 1, model: 'Xenova/detr-resnet-50' }, perfNow: 3000 },
      { inputs: { source: cam }, controls: { interval: 1, model: '' }, perfNow: 4000 },
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ aiModel: [TASK, 'Xenova/yolos-tiny', null] }], perfNow: 5000 },
      { inputs: { source: cam }, controls: { interval: 1 }, perfNow: 6000 },
    ]),
    // Detections fail and recover; Stop and Play with one on its way.
    story([
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ texture: ['cam', 20, 20] }, { aiModel: [TASK, 'Xenova/yolos-tiny', 'loaded'] }, { aiDetectFail: 'bad_alloc' }] },
      { inputs: { source: cam }, controls: { interval: 1 }, perfNow: 2000 },
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ aiDetectFail: null }], perfNow: 3000 },
      { inputs: { source: cam }, controls: { interval: 1 }, stop: true, perfNow: 4000 },
      { inputs: { source: cam }, controls: { interval: 1 }, perfNow: 5000 },
      { inputs: { source: cam }, controls: { interval: 1 }, perfNow: 6000 },
    ]),
  ],
})
