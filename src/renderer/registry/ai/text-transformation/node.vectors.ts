/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): text
 * transformed through the AI service (tests/helpers/fakeAi.ts), which answers what the story says.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const TASK = 'text2text-generation'

export default defineVectors({
  net: [
    // Only the trigger runs it, with the task's instruction before the text (the input, else the
    // typed text; a number or boolean is text); blank text clears the result.
    [
      { inputs: { trigger: 1 }, controls: { text: 'The cat sat.', task: 'summarize', maxTokens: 100 } },
      { inputs: {}, controls: { text: 'The cat sat.', task: 'summarize', maxTokens: 100 }, net: [{ aiModel: [TASK, '', 'loaded'] }, { aiAnswer: 'A cat.' }] },
      { inputs: { trigger: 1 }, controls: { text: 'The cat sat.', task: 'summarize', maxTokens: 100 } },
      { inputs: { trigger: 1 }, controls: { text: 'The cat sat.', task: 'summarize', maxTokens: 100 } },
      { inputs: { text: 'Hello', trigger: 2 }, controls: { text: 'The cat sat.', task: 'translate', maxTokens: 40 }, net: [{ aiAnswer: 'Bonjour' }] },
      { inputs: { text: 'Hello', trigger: 2 }, controls: { text: 'The cat sat.', task: 'translate', maxTokens: 40 } },
      { inputs: { text: 12, trigger: 3 }, controls: { text: '', task: 'paraphrase', maxTokens: 40 } },
      { inputs: { text: false, trigger: 4 }, controls: { text: '', task: 'other', maxTokens: 40 } },
      { inputs: { text: { a: 1 }, trigger: 5 }, controls: { text: 'typed', maxTokens: 40 } },
      { inputs: { text: '  ' }, controls: { text: 'typed', task: 'summarize', maxTokens: 40 } },
      { inputs: { text: '  ', trigger: 6 }, controls: { text: 'typed', task: 'summarize', maxTokens: 40 } },
      { inputs: { text: '  ', trigger: 6 }, controls: { text: 'typed', task: 'summarize', maxTokens: 40 } },
    ],
  ],
})
