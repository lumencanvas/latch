/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): the text's
 * sentiment through the AI service (tests/helpers/fakeAi.ts), which answers what the story says.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const TASK = 'sentiment-analysis'
const POS = [{ label: 'POSITIVE', score: 0.98 }, { label: 'NEGATIVE', score: 0.02 }]
const NEG = [{ label: 'negative', score: 0.7 }, { label: 'Very Positive', score: 0.3 }]

export default defineVectors({
  net: [
    // Not loaded, downloading, loaded: a text runs once (then again only when it changes or the
    // trigger fires), Loading holds while it's out, Done pulses for a frame as it lands; empty and
    // blank text zero the outputs without a run; a wired number is text.
    [
      { inputs: { text: 'I love it' }, controls: {} },
      { inputs: { text: 'I love it' }, controls: {}, net: [{ aiModel: [TASK, '', 'loading'] }] },
      { inputs: { text: 'I love it' }, controls: {}, net: [{ aiModel: [TASK, '', 'loaded'] }, { aiAnswer: POS }] },
      { inputs: { text: 'I love it' }, controls: {} },
      { inputs: { text: 'I love it' }, controls: {} },
      { inputs: { text: 'I love it', trigger: 1 }, controls: {}, net: [{ aiAnswer: NEG }] },
      { inputs: { text: 'I love it', trigger: 1 }, controls: {} },
      { inputs: { text: '   ' }, controls: {} },
      { inputs: { text: '' }, controls: {} },
      { inputs: { text: 'I love it' }, controls: {} },
      { inputs: { text: 42 }, controls: {}, net: [{ aiAnswer: [{ label: 'neutral', score: 0.5 }] }] },
      { inputs: { text: 42 }, controls: {} },
      { inputs: { text: true }, controls: {} },
      { inputs: { text: 'again' }, controls: {}, net: [{ aiAnswer: [] }] },
      { inputs: { text: 'again' }, controls: {} },
    ],
    // A change while one is out waits (no second run) and runs once it lands, the trigger pressed
    // meanwhile queued for the first idle frame; a failure is the error until a run works.
    [
      { inputs: { text: 'one' }, controls: {}, net: [{ aiModel: [TASK, '', 'loaded'] }, { aiAnswer: POS }, { aiLandFrames: 3 }] },
      { inputs: { text: 'two' }, controls: {} },
      { inputs: { text: 'two', trigger: true }, controls: {} },
      { inputs: { text: 'two', trigger: false }, controls: {} },
      { inputs: { text: 'two' }, controls: {} },
      { inputs: { text: 'two' }, controls: {}, net: [{ aiLandFrames: 1 }] },
      { inputs: { text: 'two' }, controls: {} },
      { inputs: { text: 'two' }, controls: {} },
      { inputs: { text: 'two' }, controls: {} },
      { inputs: { text: 'three' }, controls: {}, net: [{ aiInferFail: 'worker crashed' }] },
      { inputs: { text: 'three' }, controls: {} },
      { inputs: { text: 'three' }, controls: {} },
      { inputs: { text: '' }, controls: {} },
      { inputs: { text: 'four' }, controls: {}, net: [{ aiInferFail: null }] },
      { inputs: { text: 'four' }, controls: {} },
      { inputs: { text: 'four' }, controls: {} },
    ],
    // A model picked that isn't loaded; Stop with a run out (its answer lands after Play).
    [
      { inputs: { text: 'hi' }, controls: { model: 'someone/other-sst2' }, net: [{ aiModel: [TASK, '', 'loaded'] }] },
      { inputs: { text: 'hi' }, controls: { model: 'someone/other-sst2' }, net: [{ aiModel: [TASK, 'someone/other-sst2', 'loaded'] }, { aiAnswer: NEG }] },
      { inputs: { text: 'hi' }, controls: { model: 'someone/other-sst2' }, stop: true },
      { inputs: { text: 'hi' }, controls: { model: 'someone/other-sst2' } },
      { inputs: { text: 'hi' }, controls: { model: 'someone/other-sst2' } },
      { inputs: { text: 'hi' }, controls: { model: '' }, stop: true },
      { inputs: { text: 'hi' }, controls: { model: '' } },
      { inputs: { text: 'hi' }, controls: { model: '' } },
    ],
  ],
})
