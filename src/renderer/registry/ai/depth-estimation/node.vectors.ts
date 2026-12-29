/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): depth
 * maps of a story texture through the AI service (tests/helpers/fakeAi.ts), whose model answers
 * the luma of noise read for the texture.
 *
 * Every frame's `performance.now()` is scripted (its time, unless a step says), so the cadence
 * (twice the last estimate's time between runs, twice again under 24 fps) comes out the same.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }
const TASK = 'depth-estimation'

/** A story's frames, each `performance.now()` its time unless it says (and no controls unless it says). */
function story(steps: Array<Omit<Step, 'controls'> & Partial<Pick<Step, 'controls'>>>): Step[] {
  return steps.map((s, f) => ({ ...s, controls: s.controls ?? {}, perfNow: s.perfNow ?? (s.t ?? 1 + f * 0.1) * 1000 }))
}

export default defineVectors({
  net: [
    // Not loaded, then downloading, then loaded: estimates asked when due and painted when they
    // land; Colorize flipped (and set to a truthy string), the interval, the frame rate fast
    // (one frame's gap is too short) and slow, the texture resized.
    story([
      { inputs: { source: cam }, net: [{ texture: ['cam', 12, 8] }] },
      { inputs: { source: cam }, net: [{ aiModel: [TASK, '', 'loading'] }] },
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ aiModel: [TASK, '', 'loaded'] }] },
      { inputs: { source: cam }, controls: { interval: 1 } },
      { inputs: { source: cam }, controls: { interval: 1, colorize: true } },
      { inputs: { source: cam }, controls: { interval: 1, colorize: true } },
      { inputs: { source: cam }, controls: { interval: 1, colorize: 'yes' }, dt: 0.01 },
      { inputs: { source: cam }, controls: { interval: 1 }, dt: 0.01 },
      { inputs: { source: cam }, controls: { interval: 1 }, dt: 0.01 },
      { inputs: { source: cam }, controls: { interval: 1 }, dt: 0.01, perfNow: 1905 },
      { inputs: { source: cam }, controls: { interval: 3 } },
      { inputs: { source: cam }, controls: { interval: 3 } },
      { inputs: { source: cam }, controls: { interval: 3 }, net: [{ texture: ['cam', 6, 4] }] },
      { inputs: { source: cam }, controls: { interval: 3 }, frame: 40 },
      { inputs: { source: cam }, controls: { interval: '2', colorize: true }, frame: 41 },
      { inputs: { source: cam }, controls: { interval: 0 }, frame: 42 },
      { inputs: { source: cam }, controls: { interval: 0 }, frame: 43 },
      { inputs: { source: cam }, frame: 10 },
    ]),
    // The trigger: an interval never due, so only a rise, a new value while high or a press made
    // while an estimate is out (queued) starts one; held, it starts none.
    story([
      { inputs: { source: cam }, controls: { interval: 1000 }, net: [{ texture: ['cam', 5, 3] }, { aiModel: [TASK, '', 'loaded'] }] },
      { inputs: { source: cam, trigger: 1 }, controls: { interval: 1000 } },
      { inputs: { source: cam, trigger: 1 }, controls: { interval: 1000 } },
      { inputs: { source: cam, trigger: 1 }, controls: { interval: 1000 } },
      { inputs: { source: cam, trigger: 2 }, controls: { interval: 1000 } },
      { inputs: { source: cam, trigger: 'go' }, controls: { interval: 1000 } },
      { inputs: { source: cam, trigger: 'go' }, controls: { interval: 1000 } },
      { inputs: { source: cam, trigger: 0 }, controls: { interval: 1000 } },
      { inputs: { source: cam, trigger: true }, controls: { interval: 1000 }, perfNow: 1700 },
      { inputs: { source: cam, trigger: false }, controls: { interval: 1000 } },
      { inputs: { source: cam }, controls: { interval: 1000 } },
    ]),
    // Slow answers (three frames): a press while one is out waits for the first idle frame, and
    // two presses there are one; Loading holds meanwhile. The clock stands still to the landing,
    // so the estimate took no time and the cadence lets the waiting press start the next.
    story([
      { inputs: { source: cam, trigger: 1 }, controls: { interval: 1000 }, net: [{ texture: ['cam', 5, 3] }, { aiModel: [TASK, '', 'loaded'] }, { aiLandFrames: 3 }], perfNow: 1000 },
      { inputs: { source: cam, trigger: 2 }, controls: { interval: 1000 }, perfNow: 1000 },
      { inputs: { source: cam, trigger: 3 }, controls: { interval: 1000 }, perfNow: 1000 },
      { inputs: { source: cam, trigger: 3 }, controls: { interval: 1000 }, perfNow: 1000 },
      { inputs: { source: cam, trigger: 3 }, controls: { interval: 1000 } },
      { inputs: { source: cam, trigger: 0 }, controls: { interval: 1000 } },
      { inputs: { source: cam, trigger: 0 }, controls: { interval: 1000 }, perfNow: 2000 },
      { inputs: { source: cam, trigger: 0 }, controls: { interval: 1000 }, perfNow: 3000 },
      { inputs: { source: cam, trigger: 4 }, controls: { interval: 1000 }, net: [{ aiLandFrames: 1 }], perfNow: 4000 },
      { inputs: { source: cam }, controls: { interval: 1000 }, perfNow: 5000 },
    ]),
    // No source, then things that aren't pictures (a number, a string, zero), then a texture;
    // its press while there was none counts once a picture comes.
    story([
      { inputs: {}, net: [{ aiModel: [TASK, '', 'loaded'] }] },
      { inputs: { source: 3 } },
      { inputs: { source: 'x', trigger: 1 } },
      { inputs: { source: 0 } },
      { inputs: { source: cam }, net: [{ texture: ['cam', 4, 4] }] },
      { inputs: { source: cam } },
      { inputs: { source: 'x' } },
      { inputs: { source: cam } },
    ]),
    // Estimates fail (the message on Error), then work again (cleared); another model that isn't
    // loaded, then is; a falsy model control is the default.
    story([
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ texture: ['cam', 7, 5] }, { aiModel: [TASK, '', 'loaded'] }, { aiDepthFail: 'Session run failed' }] },
      { inputs: { source: cam }, controls: { interval: 1 } },
      { inputs: { source: cam }, controls: { interval: 1 }, perfNow: 2000 },
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ aiDepthFail: null }], perfNow: 2500 },
      { inputs: { source: cam }, controls: { interval: 1 }, perfNow: 3000 },
      { inputs: { source: cam }, controls: { interval: 1, model: 'Xenova/dpt-hybrid-midas' } },
      { inputs: { source: cam }, controls: { interval: 1, model: 'Xenova/dpt-hybrid-midas' }, net: [{ aiModel: [TASK, 'Xenova/dpt-hybrid-midas', 'loading'] }] },
      { inputs: { source: cam }, controls: { interval: 1, model: 'Xenova/dpt-hybrid-midas' }, net: [{ aiModel: [TASK, 'Xenova/dpt-hybrid-midas', 'loaded'] }] },
      { inputs: { source: cam }, controls: { interval: 1, model: 'Xenova/dpt-hybrid-midas' }, perfNow: 4000 },
      { inputs: { source: cam }, controls: { interval: 1, model: 0 }, perfNow: 5000 },
      { inputs: { source: cam }, controls: { interval: 1, model: 0 }, perfNow: 6000 },
    ]),
    // Stop and Play with an estimate on its way (it lands after, into the new run's cache), and
    // again once it landed; the model let go of while one is out.
    story([
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ texture: ['cam', 6, 6] }, { aiModel: [TASK, '', 'loaded'] }] },
      { inputs: { source: cam }, controls: { interval: 1 }, stop: true },
      { inputs: { source: cam }, controls: { interval: 1 } },
      { inputs: { source: cam }, controls: { interval: 1 }, perfNow: 1500 },
      { inputs: { source: cam }, controls: { interval: 1 }, perfNow: 1600 },
      { inputs: { source: cam }, controls: { interval: 1 }, stop: true, perfNow: 2000 },
      { inputs: { source: cam }, controls: { interval: 1 }, perfNow: 2500 },
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ aiModel: [TASK, '', null] }], perfNow: 3000 },
      { inputs: { source: cam }, controls: { interval: 1 }, perfNow: 3500 },
    ]),
  ],
})
