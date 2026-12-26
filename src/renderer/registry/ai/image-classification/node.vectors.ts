/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): a
 * picture's labels through the AI service (tests/helpers/fakeAi.ts), which answers what the story
 * says. The picture is read back only for a run.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }
const TASK = 'image-classification'
const CAT = [{ label: 'tabby cat', score: 0.8 }, { label: 'tiger', score: 0.1 }]

export default defineVectors({
  net: [
    // Not loaded (a press waits for it), then loaded: a run every Frame Interval frames or on a
    // trigger, none while one is out; Top K goes with it; an input that isn't a picture is the
    // error once the model is loaded; a failure is the error.
    [
      { inputs: { image: cam, trigger: 1 }, controls: { topK: 3, interval: 4 }, frame: 1, net: [{ texture: ['cam', 8, 6] }] },
      { inputs: { image: cam, trigger: 1 }, controls: { topK: 3, interval: 4 }, frame: 2, net: [{ aiModel: [TASK, '', 'loaded'] }, { aiAnswer: CAT }] },
      { inputs: { image: cam }, controls: { topK: 3, interval: 4 }, frame: 3 },
      { inputs: { image: cam }, controls: { topK: 3, interval: 4 }, frame: 4 },
      { inputs: { image: cam }, controls: { topK: 3, interval: 4 }, frame: 6 },
      { inputs: { image: cam }, controls: { topK: 3, interval: 4 }, frame: 7, net: [{ aiAnswer: [] }] },
      { inputs: { image: cam }, controls: { topK: 3, interval: 4 }, frame: 8 },
      { inputs: { image: cam, trigger: 2 }, controls: { topK: 1, interval: '50' }, frame: 9, net: [{ aiAnswer: [{ label: 'dog' }] }] },
      { inputs: { image: cam }, controls: { topK: 1, interval: '50' }, frame: 10 },
      { inputs: { image: 'not a picture' }, controls: { topK: 1, interval: 50 }, frame: 11 },
      { inputs: { image: 'not a picture', trigger: 3 }, controls: { topK: 1, interval: 50 }, frame: 12 },
      { inputs: {}, controls: { topK: 1, interval: 50 }, frame: 13 },
      { inputs: { image: cam, trigger: 4 }, controls: { topK: 1, interval: 50 }, frame: 14, net: [{ aiInferFail: 'bad tensor' }] },
      { inputs: { image: cam }, controls: { topK: 1, interval: 50 }, frame: 15 },
      { inputs: { image: cam }, controls: { topK: 1, interval: 50 }, frame: 16, stop: true },
      { inputs: { image: cam }, controls: { topK: 1, interval: 50 }, frame: 17, net: [{ aiInferFail: null }] },
      { inputs: { image: cam }, controls: { topK: 1, interval: 50 }, frame: 18 },
    ],
  ],
})
