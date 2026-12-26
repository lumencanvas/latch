/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): text
 * generated through the AI service (tests/helpers/fakeAi.ts), which answers what the story says.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const TASK = 'text-generation'

export default defineVectors({
  net: [
    // Only the trigger runs it: the Prompt input, else a trigger that is text, else the control;
    // Max Tokens and Temperature go with it. Held, it runs once; an empty prompt clears the text.
    [
      { inputs: { trigger: 1 }, controls: { prompt: 'Once upon a time', maxTokens: 50, temperature: 0.7 } },
      { inputs: {}, controls: { prompt: 'Once upon a time', maxTokens: 50, temperature: 0.7 }, net: [{ aiModel: [TASK, '', 'loaded'] }, { aiAnswer: 'Once upon a time there was a fox.' }] },
      { inputs: { trigger: 1 }, controls: { prompt: 'Once upon a time', maxTokens: 50, temperature: 0.7 } },
      { inputs: { trigger: 1 }, controls: { prompt: 'Once upon a time', maxTokens: 50, temperature: 0.7 } },
      { inputs: { trigger: 0 }, controls: { prompt: 'Once upon a time', maxTokens: 50, temperature: 0.7 } },
      { inputs: { prompt: 'A poem about rain', trigger: 1 }, controls: { prompt: 'Once upon a time', maxTokens: 20, temperature: 1.4 }, net: [{ aiAnswer: 'Rain on the roof' }] },
      { inputs: { prompt: 'A poem about rain', trigger: 1 }, controls: { prompt: 'Once upon a time', maxTokens: 20, temperature: 1.4 } },
      { inputs: { trigger: '  Tell me a joke ' }, controls: { prompt: 'Once upon a time', maxTokens: 50, temperature: 0.7 } },
      { inputs: { trigger: '  Tell me a joke ' }, controls: { prompt: 'Once upon a time', maxTokens: 50, temperature: 0.7 } },
      { inputs: { trigger: 'x' }, controls: { prompt: '', maxTokens: 50, temperature: 0.7 } },
      { inputs: { prompt: '', trigger: true }, controls: { prompt: '   ', maxTokens: 50, temperature: 0.7 } },
      { inputs: { prompt: '', trigger: false }, controls: { prompt: '   ', maxTokens: 50, temperature: 0.7 } },
      { inputs: {}, controls: { prompt: 'Once', maxTokens: 50, temperature: 0.7 } },
      { inputs: { trigger: '   ' }, controls: { prompt: 'Once', maxTokens: 50, temperature: 0.7 } },
      { inputs: { trigger: '   ' }, controls: { prompt: 'Once', maxTokens: 50, temperature: 0.7 } },
      { inputs: { trigger: 2 }, controls: {} },
      { inputs: { trigger: 2 }, controls: {} },
    ],
    // A press while one is out waits for the first idle frame; a failure is the error until a
    // run works; a wired prompt that isn't text throws once it's triggered.
    [
      { inputs: { trigger: 1 }, controls: { prompt: 'a', maxTokens: 10, temperature: 0.1 }, net: [{ aiModel: [TASK, '', 'loaded'] }, { aiAnswer: 'b' }, { aiLandFrames: 2 }] },
      { inputs: { trigger: 2 }, controls: { prompt: 'a', maxTokens: 10, temperature: 0.1 } },
      { inputs: { trigger: 2 }, controls: { prompt: 'a', maxTokens: 10, temperature: 0.1 } },
      { inputs: { trigger: 2 }, controls: { prompt: 'a', maxTokens: 10, temperature: 0.1 }, net: [{ aiInferFail: 'out of memory' }] },
      { inputs: { trigger: 2 }, controls: { prompt: 'a', maxTokens: 10, temperature: 0.1 } },
      { inputs: { trigger: 2 }, controls: { prompt: 'a', maxTokens: 10, temperature: 0.1 } },
      { inputs: { trigger: 3 }, controls: { prompt: 'a', maxTokens: 10, temperature: 0.1 }, net: [{ aiLandFrames: 1 }] },
      { inputs: { trigger: 3 }, controls: { prompt: 'a', maxTokens: 10, temperature: 0.1 } },
      { inputs: { trigger: 3 }, controls: { prompt: 'a', maxTokens: 10, temperature: 0.1 } },
      { inputs: { prompt: 7 }, controls: { prompt: 'a', maxTokens: 10, temperature: 0.1 } },
      { inputs: { prompt: 7, trigger: 4 }, controls: { prompt: 'a', maxTokens: 10, temperature: 0.1 } },
      { inputs: { prompt: 0, trigger: 5 }, controls: { prompt: 'a', maxTokens: 10, temperature: 0.1 }, net: [{ aiInferFail: null }] },
      { inputs: { prompt: 0, trigger: 5 }, controls: { prompt: 'a', maxTokens: 10, temperature: 0.1 } },
      { inputs: {}, controls: { prompt: 'a', maxTokens: 10, temperature: 0.1 }, stop: true },
      { inputs: {}, controls: { prompt: 'a', maxTokens: 10, temperature: 0.1 } },
    ],
  ],
})
