/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): a caption
 * of a picture by the device's model through the AI service (tests/helpers/fakeAi.ts) or by an AI
 * Endpoint connection's vision model (the picture sent as a JPEG at most 1024 px on its longer
 * side, named by its read), each answering what the story says.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const cam = { $texture: 'cam' }
const big = { $texture: 'big' }
const TASK = 'image-to-text'
const ai: NetEvent = { conn: 'ai', protocol: 'ai-endpoint', status: 'connected' }

export default defineVectors({
  net: [
    [
      { inputs: { image: cam }, controls: { interval: 3 }, frame: 1, net: [{ texture: ['cam', 10, 6] }, { aiModel: [TASK, '', 'loading'] }] },
      { inputs: { image: cam }, controls: { interval: 3 }, frame: 2, net: [{ aiModel: [TASK, '', 'loaded'] }, { aiAnswer: 'A cat on a mat.' }] },
      { inputs: { image: cam }, controls: { interval: 3 }, frame: 3 },
      { inputs: { image: cam }, controls: { interval: 3 }, frame: 4 },
      { inputs: { image: cam }, controls: { interval: 3 }, frame: 5, net: [{ aiAnswer: 'A dog.' }] },
      { inputs: { image: 7 }, controls: { interval: 3 }, frame: 6 },
      { inputs: { image: big, trigger: 1 }, controls: { engine: 'endpoint', endpoint: 'ai', interval: 50 }, frame: 7, net: [{ texture: ['big', 2048, 1000] }, ai] },
      { inputs: { image: big }, controls: { engine: 'endpoint', endpoint: 'ai', interval: 50 }, frame: 8, net: [{ chatText: 0, text: '  A wide view. ' }, { chatEnd: 0 }] },
      { inputs: { image: big }, controls: { engine: 'endpoint', endpoint: 'ai', interval: 50 }, frame: 9 },
      { inputs: { image: big, trigger: 2 }, controls: { engine: 'endpoint', endpoint: 'gone', interval: 50 }, frame: 10 },
    ],
  ],
})
