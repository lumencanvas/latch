/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): a text's
 * embedding through the AI service (tests/helpers/fakeAi.ts), which answers what the story says.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const TASK = 'feature-extraction'

export default defineVectors({
  net: [
    // Not loaded, then loaded: a text runs once, again when it changes or the trigger fires;
    // blank text clears the embedding; a wired number is text; a failure is the error.
    [
      { inputs: { text: 'hello' }, controls: {} },
      { inputs: { text: 'hello' }, controls: {}, net: [{ aiModel: [TASK, '', 'loaded'] }, { aiAnswer: [0.1, -0.2, 0.3] }] },
      { inputs: { text: 'hello' }, controls: {} },
      { inputs: { text: 'hello', trigger: true }, controls: {}, net: [{ aiAnswer: [1, 2] }] },
      { inputs: { text: 'hello', trigger: true }, controls: {} },
      { inputs: { text: ' ' }, controls: {} },
      { inputs: { text: 3.5 }, controls: {}, net: [{ aiInferFail: 'no memory' }] },
      { inputs: { text: 3.5 }, controls: {} },
      { inputs: { text: 3.5 }, controls: {} },
      { inputs: { text: 'world' }, controls: {}, net: [{ aiInferFail: null }, { aiAnswer: [] }] },
      { inputs: { text: 'world' }, controls: {} },
      { inputs: { text: 'world' }, controls: {}, stop: true },
      { inputs: { text: 'world' }, controls: {} },
    ],
  ],
})
