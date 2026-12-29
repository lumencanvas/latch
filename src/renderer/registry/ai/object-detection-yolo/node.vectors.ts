/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): live
 * detection of a story texture through the AI service (tests/helpers/fakeAi.ts), whose YOLO model
 * answers boxes made of noise read for the texture, or what a story says.
 *
 * Every frame's `performance.now()` is scripted (its time, unless a step says), so the cadence
 * (twice the last detection's time between runs), the boxes' easing (150 ms) and the HUD's
 * latency come out the same.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }

/** A story's frames, each `performance.now()` its time unless it says (and no controls unless it says). */
function story(steps: Array<Omit<Step, 'controls'> & Partial<Pick<Step, 'controls'>>>): Step[] {
  return steps.map((s, f) => ({ ...s, controls: s.controls ?? {}, perfNow: s.perfNow ?? (s.t ?? 1 + f * 0.1) * 1000 }))
}

/** Boxes a story gives: COCO labels and others, at the edges, a label of nothing, a score of none. */
const EDGES = [
  { label: 'person', score: 0.912, box: { xmin: 2, ymin: 1, xmax: 30, ymax: 40 } },
  { label: 'person', score: 0.455, box: { xmin: 40, ymin: 20, xmax: 63, ymax: 47 } },
  { label: 'zebra-ish', score: 0.5, box: { xmin: -4, ymin: 30, xmax: 10, ymax: 34 } },
  { label: '', score: 0.7, box: { xmin: 10, ymin: 10, xmax: 20, ymax: 20 } },
  { label: 'toothbrush', box: { xmin: 50, ymin: 5, xmax: 70, ymax: 9 } },
]

export default defineVectors({
  net: [
    // Boxes of noise asked when due (the first frame, then each interval) and drawn every frame
    // over the picture, easing from where they were; the HUD's count, top label and latency; the
    // texture resized; the frame rate slow (the gap doubles); the interval as a string and 0.
    story([
      { inputs: { source: cam }, net: [{ texture: ['cam', 64, 48] }] },
      { inputs: { source: cam }, controls: { interval: 1 } },
      { inputs: { source: cam }, controls: { interval: 1 } },
      { inputs: { source: cam }, controls: { interval: 1 } },
      { inputs: { source: cam }, controls: { interval: 1 }, dt: 0.05 },
      { inputs: { source: cam }, controls: { interval: 1 }, dt: 0.05 },
      { inputs: { source: cam }, controls: { interval: 2 }, net: [{ texture: ['cam', 80, 40] }] },
      { inputs: { source: cam }, controls: { interval: '2' } },
      { inputs: { source: cam }, controls: { interval: 0 } },
      { inputs: { source: cam }, controls: { interval: 0 }, perfNow: 3000 },
      { inputs: { source: cam }, controls: { interval: 0 }, perfNow: 3050 },
      { inputs: { source: cam }, frame: 50 },
    ]),
    // A story's boxes through each look: outlines, corner brackets, filled, one colour, a line
    // width, no labels (no HUD either), no boxes; a label tag flipped inside at the top, clamped at
    // both sides; a label of nothing has no tag, a box with no score a label alone.
    story([
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ texture: ['cam', 64, 48] }, { aiDetections: EDGES }] },
      { inputs: { source: cam }, controls: { interval: 1 } },
      { inputs: { source: cam }, controls: { interval: 1, boxStyle: 'corners' } },
      { inputs: { source: cam }, controls: { interval: 1, boxStyle: 'filled', colorMode: 'uniform', boxColor: '#ff8800' } },
      { inputs: { source: cam }, controls: { interval: 1, colorMode: 'uniform', boxColor: '#202020', lineWidth: 3 } },
      { inputs: { source: cam }, controls: { interval: 1, colorMode: 'uniform', boxColor: 'tomato' } },
      { inputs: { source: cam }, controls: { interval: 1, showLabels: false } },
      { inputs: { source: cam }, controls: { interval: 1, showBoxes: false } },
      { inputs: { source: cam }, controls: { interval: 1, boxStyle: '', colorMode: '', boxColor: '', showBoxes: 0 } },
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ aiDetections: [] }] },
      { inputs: { source: cam }, controls: { interval: 1 } },
    ]),
    // Slow answers with the model downloading: the HUD says how far while Loading, then loading
    // once it's done (100%), and the landing clears it; the threshold, IoU and model passed on,
    // a model of nothing being the default.
    story([
      { inputs: { source: cam }, controls: { interval: 1, threshold: 0.4, iou: 0.6 }, net: [{ texture: ['cam', 40, 30] }, { aiLandFrames: 3 }] },
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ aiProgress: 0 }] },
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ aiProgress: 42.5 }] },
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ aiProgress: 100 }] },
      { inputs: { source: cam }, controls: { interval: 1 } },
      { inputs: { source: cam }, controls: { interval: 1, modelUrl: 'https://example.com/yolov8n.onnx' }, net: [{ aiLandFrames: 1 }], perfNow: 5000 },
      { inputs: { source: cam }, controls: { interval: 1, modelUrl: '' }, perfNow: 6000 },
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ aiProgress: 7 }], perfNow: 7000 },
      { inputs: { source: cam }, controls: { interval: 1 }, perfNow: 8000 },
    ]),
    // Detections fail (the message on Error, the old boxes kept), then work again (cleared).
    story([
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ texture: ['cam', 32, 32] }, { aiDetections: EDGES.slice(0, 2) }] },
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ aiDetectFail: 'Session run failed' }], perfNow: 2000 },
      { inputs: { source: cam }, controls: { interval: 1 }, perfNow: 3000 },
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ aiDetectFail: null }], perfNow: 4000 },
      { inputs: { source: cam }, controls: { interval: 1 }, perfNow: 5000 },
      { inputs: { source: cam }, controls: { interval: 1 }, perfNow: 6000 },
    ]),
    // The trigger runs one now, whatever the interval, while it's held (as often as the cadence
    // lets it); no source, and things that aren't pictures, keep what was last shown.
    story([
      { inputs: {}, controls: { interval: 1000 } },
      { inputs: { source: 3 }, controls: { interval: 1000 } },
      { inputs: { source: 'x', trigger: 1 }, controls: { interval: 1000 } },
      { inputs: { source: cam }, controls: { interval: 1000 }, net: [{ texture: ['cam', 24, 16] }] },
      { inputs: { source: cam, trigger: 1 }, controls: { interval: 1000 } },
      { inputs: { source: cam, trigger: 1 }, controls: { interval: 1000 } },
      { inputs: { source: cam, trigger: 'go' }, controls: { interval: 1000 }, perfNow: 1500 },
      { inputs: { source: cam, trigger: 0 }, controls: { interval: 1000 }, perfNow: 2000 },
      { inputs: { source: cam, trigger: false }, controls: { interval: 1000 }, perfNow: 2500 },
      { inputs: { source: 0 }, controls: { interval: 1000 } },
      { inputs: { source: 'x' }, controls: { interval: 1000 } },
      { inputs: { source: cam, trigger: true }, controls: { interval: 1000 }, perfNow: 4000 },
    ]),
    // Stop and Play with a detection on its way: it lands after, and only its progress reset
    // reaches the new run; a failure that lands after a Stop does reach it.
    story([
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ texture: ['cam', 30, 20] }] },
      { inputs: { source: cam }, controls: { interval: 1 }, stop: true },
      { inputs: { source: cam }, controls: { interval: 1 } },
      { inputs: { source: cam }, controls: { interval: 1 }, perfNow: 1500 },
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ aiDetectFail: 'Out of memory' }], perfNow: 2000 },
      { inputs: { source: cam }, controls: { interval: 1 }, stop: true, perfNow: 2500 },
      { inputs: { source: cam }, controls: { interval: 1 }, perfNow: 3000 },
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ aiDetectFail: null }], perfNow: 4000 },
      { inputs: { source: cam }, controls: { interval: 1 }, perfNow: 5000 },
    ]),
  ],
})
