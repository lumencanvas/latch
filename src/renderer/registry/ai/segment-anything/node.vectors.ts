/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): masks of a
 * story texture through the AI service (tests/helpers/fakeAi.ts), whose model answers what the
 * story says. The cut-out is made of the picture read back, whose pixels are noise seeded by the
 * texture (tests/helpers/fakeCanvas.ts).
 *
 * Every frame's `performance.now()` is a second on from the last unless a step says, so a run is
 * due whenever the image or the point asks for one.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }
const TASK = 'mask-generation'

/** A mask at the picture's size (4 × 3), and one smaller (2 × 2), sampled from the picture. */
const SAME = { width: 4, height: 3, data: [0, 1, 1, 0, 1, 1, 1, 0, 0, 0, 255, 0], score: 0.91 }
const SMALL = { width: 2, height: 2, data: [1, 0, 0, 1], score: 0.5 }

/** A story's frames, each `performance.now()` a second on unless it says (and no controls unless it says). */
function story(steps: Array<Omit<Step, 'controls'> & Partial<Pick<Step, 'controls'>>>): Step[] {
  return steps.map((s, f) => ({ ...s, controls: s.controls ?? {}, perfNow: s.perfNow ?? (f + 1) * 1000 }))
}

export default defineVectors({
  net: [
    // Not loaded, downloading, loaded: the picture's mask and cut-out; a moved point decodes
    // against the picture encoded; Background applies to the next mask (not the one shown);
    // Trigger reads the picture again, whose mask comes back smaller; a point that isn't a
    // number is the middle; a failure kept until the next answer; sources it can't read.
    story([
      { inputs: { source: cam }, net: [{ texture: ['cam', 4, 3] }] },
      { inputs: { source: cam }, net: [{ aiModel: [TASK, '', 'loading'] }] },
      { inputs: { source: cam }, net: [{ aiModel: [TASK, '', 'loaded'] }, { aiAnswer: SAME }] },
      { inputs: { source: cam } },
      { inputs: { source: cam, x: 0.25, y: 0.1 } },
      { inputs: { source: cam, x: 0.25, y: 0.1 }, controls: { background: 'black' } },
      { inputs: { source: cam, x: 0.25, y: 0.1 }, controls: { background: 'white' } },
      { inputs: { source: cam, x: 0.25, y: 0.1, trigger: 1 }, controls: { background: 'white' }, net: [{ aiAnswer: SMALL }] },
      { inputs: { source: cam, x: 0.25, y: 0.1 }, controls: { background: 'transparent' } },
      { inputs: { source: cam, x: 'abc', y: 2 } },
      { inputs: { source: cam, trigger: 1 }, net: [{ aiInferFail: 'bad_alloc' }] },
      { inputs: { source: cam } },
      { inputs: { source: cam }, controls: { interval: 1 }, net: [{ aiInferFail: null }, { aiAnswer: SAME }] },
      { inputs: { source: cam }, controls: { interval: 1 } },
      { inputs: { source: 'nope' }, controls: { interval: 1 } },
      { inputs: { source: null }, controls: { interval: 1 } },
    ]),
    // A slow answer: while it's out nothing else is asked, then the interval (as a string) asks
    // again; Stop with one out, Play asking afresh, and the late answers landing after.
    story([
      { inputs: { source: cam }, net: [{ texture: ['cam', 4, 3] }, { aiModel: [TASK, '', 'loaded'] }, { aiAnswer: SAME }, { aiLandFrames: 2 }] },
      { inputs: { source: cam, x: 0.9 } },
      { inputs: { source: cam, x: 0.9 }, controls: { interval: '2' } },
      { inputs: { source: cam, x: 0.9 }, controls: { interval: '2' }, net: [{ aiLandFrames: 3 }] },
      { inputs: { source: cam, x: 0.9 }, controls: { interval: '2' } },
      { inputs: { source: cam, x: 0.9 }, controls: { interval: '2' }, stop: true, net: [{ aiAnswer: SMALL }] },
      { inputs: { source: cam, x: 0.9 }, controls: { interval: '2' } },
      { inputs: { source: cam, x: 0.9 }, controls: { interval: '2', background: 'black' } },
      { inputs: { source: cam, x: 0.9 }, controls: { interval: '2', background: 'black' } },
      { inputs: { source: cam, x: 0.9 }, controls: { interval: '2', background: 'black' } },
      { inputs: { source: cam, x: 0.9 }, controls: { interval: '2', background: 'black' } },
    ]),
  ],
})
