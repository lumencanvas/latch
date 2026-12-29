/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): a
 * picture's objects through the AI service (tests/helpers/fakeAi.ts), whose detector answers boxes
 * made of noise or the story's. The picture is read back only for a run.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }
const TASK = 'object-detection'

export default defineVectors({
  net: [
    // A run every Frame Interval frames or on a trigger, the threshold with it; the story's boxes
    // and noise boxes; a failure; a picked model not loaded.
    [
      { inputs: { image: cam }, controls: { threshold: 0.4, interval: 3 }, frame: 1, net: [{ texture: ['cam', 20, 10] }, { aiModel: [TASK, '', 'loaded'] }] },
      { inputs: { image: cam }, controls: { threshold: 0.4, interval: 3 }, frame: 2 },
      { inputs: { image: cam }, controls: { threshold: 0.4, interval: 3 }, frame: 3 },
      { inputs: { image: cam }, controls: { threshold: 0.4, interval: 3 }, frame: 4, net: [{ aiDetections: [{ label: 'cup', score: 0.9, box: { xmin: 1, ymin: 2, xmax: 5, ymax: 6 } }] }] },
      { inputs: { image: cam }, controls: { threshold: 0.4, interval: 3 }, frame: 5 },
      { inputs: { image: cam, trigger: true }, controls: { threshold: 0.7, interval: 30 }, frame: 6, net: [{ aiDetections: null }] },
      { inputs: { image: cam, trigger: true }, controls: { threshold: 0.7, interval: 30 }, frame: 7 },
      { inputs: { image: cam, trigger: 'again' }, controls: { threshold: 0.7, interval: 30 }, frame: 8, net: [{ aiDetectFail: 'detector broke' }] },
      { inputs: { image: cam }, controls: { threshold: 0.7, interval: 30 }, frame: 9 },
      { inputs: { image: 42 }, controls: { threshold: 0.7, interval: 30 }, frame: 10 },
      { inputs: { image: cam }, controls: { threshold: 0.7, interval: 30, model: 'Xenova/yolos-tiny' }, frame: 11 },
      { inputs: { image: 42 }, controls: { threshold: 0.7, interval: 30, model: 'Xenova/yolos-tiny' }, frame: 12 },
    ],
  ],
})
