/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): segments
 * of a story texture through the AI service (tests/helpers/fakeAi.ts), whose model answers what
 * the story says. The overlay is made of the picture read back, whose pixels are noise seeded by
 * the texture (tests/helpers/fakeCanvas.ts), so a texture that doesn't change reads the same.
 *
 * Every frame's `performance.now()` is a second on from the last unless a step says, and frames
 * are short, so a run is due two seconds after the last began.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }
const TASK = 'mask-generation'

/**
 * A 4 × 3 label map with each segment's whole mask (bitsets; the first covers a pixel the second
 * hides), and a label (3) past the segments;
 * a 2 × 2 one with no masks, sampled from the picture.
 */
const MAP = {
  width: 4,
  height: 3,
  labels: [1, 1, 2, 0, 1, 2, 2, 0, 0, 0, 3, 1],
  masks: [[23, 8], [100, 0]],
  segments: [
    { score: 0.95, area: 0.4, box: [0, 0, 0.5, 0.67] },
    { score: 0.85, area: 0.25, box: [0.25, 0, 0.75, 0.67] },
  ],
}
const SMALL = {
  width: 2,
  height: 2,
  labels: [1, 0, 2, 1],
  segments: [
    { score: 0.9, area: 0.5, box: [0, 0, 1, 1] },
    { score: 0.81, area: 0.25, box: [0.5, 0.5, 1, 1] },
  ],
}

/** A story's frames, each a second on and short unless it says (and no controls unless it says). */
function story(steps: Array<Omit<Step, 'controls'> & Partial<Pick<Step, 'controls'>>>): Step[] {
  return steps.map((s, f) => ({ ...s, controls: s.controls ?? {}, dt: s.dt ?? 0.01, perfNow: s.perfNow ?? (f + 1) * 1000 }))
}

export default defineVectors({
  net: [
    // Not loaded, downloading, loaded: the segments, overlay, mask and list; Mask Index and the
    // opacity build again; new settings decode against the picture encoded; Trigger reads it
    // again; on the interval a still picture isn't sent, a resized one is; settings with the
    // interval due reuse the still picture; Mask Index past the masks; a failure; a source it
    // can't read.
    story([
      { inputs: { source: cam }, net: [{ texture: ['cam', 4, 3] }] },
      { inputs: { source: cam }, net: [{ aiModel: [TASK, '', 'loading'] }] },
      { inputs: { source: cam }, net: [{ aiModel: [TASK, '', 'loaded'] }, { aiAnswer: MAP }] },
      { inputs: { source: cam } },
      { inputs: { source: cam }, controls: { index: 1 } },
      { inputs: { source: cam, index: 1.7 }, controls: { opacity: 1 } },
      { inputs: { source: cam }, controls: { perSide: 4.4, opacity: 1 }, net: [{ aiAnswer: SMALL }] },
      { inputs: { source: cam }, controls: { perSide: 4.4, opacity: 1 } },
      { inputs: { source: cam, trigger: 1 }, controls: { perSide: 4.4, index: 1 } },
      { inputs: { source: cam }, controls: { perSide: 4.4, index: 1 } },
      { inputs: { source: cam }, controls: { perSide: 4.4, interval: 1 } },
      { inputs: { source: cam }, controls: { perSide: 4.4, interval: 1 }, net: [{ texture: ['cam', 6, 4] }, { aiAnswer: MAP }] },
      { inputs: { source: cam }, controls: { perSide: 4.4, interval: 1 } },
      { inputs: { source: cam }, controls: { perSide: 4.4, interval: 1, minScore: 0.9, index: 5 } },
      { inputs: { source: cam }, controls: { perSide: 4.4, minScore: 0.9, index: 5, opacity: -2 } },
      { inputs: { source: cam, trigger: 1 }, controls: { perSide: 4.4, minScore: 0.9 }, net: [{ aiInferFail: 'bad_alloc' }] },
      { inputs: { source: cam }, controls: { perSide: 4.4, minScore: 0.9 } },
      { inputs: { source: 'nope' }, controls: { perSide: 4.4, minScore: 0.9 } },
    ]),
    // Stop with a run out: Play asks afresh, and the late answer still lands after it.
    story([
      { inputs: { source: cam }, net: [{ texture: ['cam', 4, 3] }, { aiModel: [TASK, '', 'loaded'] }, { aiAnswer: MAP }, { aiLandFrames: 3 }] },
      { inputs: { source: cam }, controls: { maxSegments: 'many' } },
      { inputs: { source: cam }, stop: true, net: [{ aiAnswer: SMALL }, { aiLandFrames: 1 }] },
      { inputs: { source: cam } },
      { inputs: { source: cam } },
      { inputs: { source: cam }, controls: { minSize: 50 } },
      { inputs: { source: cam }, controls: { minSize: 50 } },
    ]),
  ],
})
