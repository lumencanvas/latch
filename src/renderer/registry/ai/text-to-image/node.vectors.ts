/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): pictures
 * made by the AI service (tests/helpers/fakeAi.ts), whose model answers what the story says.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

const TASK = 'text-to-image'

/** A 2 × 1 picture: one red pixel, one translucent blue. */
const PICTURE = { width: 2, height: 1, data: [255, 0, 0, 255, 0, 0, 255, 128] }
/** A 1 × 2 one, so the canvas is resized. */
const TALL = { width: 1, height: 2, data: [10, 20, 30, 255, 40, 50, 60, 255] }

/** A story's frames, with no controls unless one says. */
function story(steps: Array<Omit<Step, 'controls'> & Partial<Pick<Step, 'controls'>>>): Step[] {
  return steps.map((s) => ({ ...s, controls: s.controls ?? {} }))
}

export default defineVectors({
  net: [
    // Not loaded, then downloading, then loaded: a rise with no prompt is the error; a prompt's
    // picture reports its progress (over 100 held at 1) and lands, Done for that frame; a rise
    // while it's being made starts none; the next picture is uploaded to the same texture.
    story([
      { inputs: { prompt: 'a fox', trigger: 1 } },
      { inputs: { prompt: 'a fox' }, net: [{ aiModel: [TASK, '', 'loading'] }] },
      { inputs: { trigger: 1 }, net: [{ aiModel: [TASK, '', 'loaded'] }] },
      { inputs: { prompt: '   ', trigger: 0 } },
      { inputs: { prompt: '   ', trigger: 1 } },
      { inputs: { prompt: ' a fox ', trigger: 0 }, net: [{ aiAnswer: PICTURE }, { aiLandFrames: 3 }] },
      { inputs: { prompt: ' a fox ', trigger: 1 } },
      { inputs: { prompt: 'a cat', trigger: 0 }, net: [{ aiProgress: 40 }] },
      { inputs: { prompt: 'a cat', trigger: 1 }, net: [{ aiProgress: 75 }, { aiProgress: 250 }] },
      { inputs: { prompt: 'a cat', trigger: 1 } },
      { inputs: { prompt: 'a cat', trigger: 1 } },
      { inputs: { prompt: 'a cat', trigger: 0 }, net: [{ aiAnswer: TALL }, { aiLandFrames: 1 }] },
      { inputs: { prompt: 'a cat', trigger: true } },
      { inputs: { prompt: 'a cat' }, net: [{ aiProgress: 10 }] },
      { inputs: { prompt: 'a cat' } },
    ]),
    // A picture that fails, the button (a press while one is out starts none), a picture made
    // after another model is picked but not loaded, and Stop while one is out: it's dropped, and
    // the node starts clean.
    story([
      { inputs: { prompt: 'a fox' }, net: [{ aiModel: [TASK, '', 'loaded'] }, { aiInferFail: 'Out of memory' }] },
      { inputs: { prompt: 'a fox' }, action: 'generate' },
      { inputs: { prompt: 'a fox' }, net: [{ aiInferFail: null }, { aiAnswer: PICTURE }, { aiLandFrames: 2 }] },
      { inputs: { prompt: 'a fox' }, action: 'generate' },
      { inputs: { prompt: 'a fox' }, action: 'generate' },
      { inputs: { prompt: 'a fox' } },
      { inputs: { prompt: 'a fox' }, controls: { model: 'someone/Other-Model' } },
      { inputs: { prompt: 'a fox', trigger: 1 } },
      { inputs: { prompt: 'a fox', trigger: 0 }, net: [{ aiModel: [TASK, 'someone/Other-Model', 'loaded'] }] },
      { inputs: { prompt: 'a fox', trigger: 1 }, controls: { model: 'someone/Other-Model' }, net: [{ aiLandFrames: 3 }] },
      { inputs: { prompt: 'a fox' }, controls: { model: 'someone/Other-Model' }, net: [{ aiProgress: 50 }] },
      { inputs: { prompt: 'a fox' }, controls: { model: 'someone/Other-Model' }, stop: true },
      { inputs: { prompt: 'a fox' }, controls: { model: 'someone/Other-Model' } },
      { inputs: { prompt: 'a fox' }, controls: { model: 'someone/Other-Model' } },
    ]),
  ],
})
