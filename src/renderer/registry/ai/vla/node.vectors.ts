/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): an
 * instruction about a picture, answered by the device's model through the AI service
 * (tests/helpers/fakeAi.ts) or by an AI Endpoint connection's vision model (the picture sent as a
 * JPEG, named by its read), each answering what the story says.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const cam = { $texture: 'cam' }
const TASK = 'image-text-to-text'
const ai: NetEvent = { conn: 'ai', protocol: 'ai-endpoint', status: 'connected' }
const local = { instruction: 'Which way?', maxTokens: 10.7, interval: 5 }
const remote = { ...local, engine: 'endpoint', endpoint: 'ai' }

export default defineVectors({
  net: [
    // On this device: not loaded, then loaded; a run every Frame Interval frames or on a trigger,
    // the Instruction input over the control's, Max Tokens floored; a picture that can't be read,
    // or none, clears the action.
    [
      { inputs: { image: cam, instruction: 'turn?' }, controls: local, frame: 1, net: [{ texture: ['cam', 16, 8] }] },
      { inputs: { image: cam, instruction: 'turn?' }, controls: local, frame: 2, net: [{ aiModel: [TASK, '', 'loaded'] }, { aiAnswer: 'left' }] },
      { inputs: { image: cam }, controls: local, frame: 3 },
      { inputs: { image: cam, trigger: 1 }, controls: local, frame: 4, net: [{ aiAnswer: 'right' }] },
      { inputs: { image: cam }, controls: local, frame: 5 },
      { inputs: { image: 'x' }, controls: local, frame: 6 },
      { inputs: {}, controls: local, frame: 7 },
      { inputs: { image: cam }, controls: { ...local, instruction: '' }, frame: 12, net: [{ aiInferFail: 'out of memory' }] },
      { inputs: { image: cam }, controls: { ...local, instruction: '' }, frame: 13 },
    ],
    // On an endpoint: none chosen, one chosen that isn't there, then up; each run asks it about the
    // picture as a JPEG; its answer, its failure, and Stop with one out (aborted).
    [
      { inputs: { image: cam }, controls: { ...remote, endpoint: '' }, frame: 1, net: [{ texture: ['cam', 16, 8] }] },
      { inputs: { image: cam }, controls: remote, frame: 2 },
      { inputs: { image: cam, trigger: 1 }, controls: remote, frame: 3, net: [ai] },
      { inputs: { image: cam }, controls: remote, frame: 4, net: [{ chatText: 0, text: 'go ' }] },
      { inputs: { image: cam }, controls: remote, frame: 5, net: [{ chatText: 0, text: 'forward' }, { chatEnd: 0 }] },
      { inputs: { image: cam }, controls: remote, frame: 6 },
      { inputs: { image: cam, trigger: 2 }, controls: remote, frame: 7 },
      { inputs: { image: cam }, controls: remote, frame: 8, net: [{ chatFail: 1, error: 'The endpoint answered 500: oops' }] },
      { inputs: { image: cam }, controls: remote, frame: 9 },
      { inputs: { image: cam, trigger: 3 }, controls: remote, frame: 10 },
      { inputs: { image: cam }, controls: remote, frame: 11, stop: true },
      { inputs: { image: cam }, controls: remote, frame: 12 },
      { inputs: { image: cam }, controls: remote, frame: 13 },
    ],
  ],
})
