/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): story
 * textures on its input, drawn into the node's preview at most 30 times a second of the scripted
 * `performance.now()`. The preview is a canvas holding the texture last drawn, which records as
 * that texture.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

const a = { $texture: 'a' }
const b = { $texture: 'b' }

/** Frames 0.1 s apart from 1 s, each `performance.now()` as the step says (its time if not). */
function story(steps: Array<Omit<Step, 'controls'> & Partial<Pick<Step, 'controls'>>>): Step[] {
  return steps.map((s, f) => ({ ...s, controls: s.controls ?? {}, perfNow: s.perfNow ?? (1 + f * 0.1) * 1000 }))
}

export default defineVectors({
  net: [
    // Drawn, then held between refreshes (a new texture waits for the next one), at and just
    // under 1/30 s apart; nothing; things that aren't textures; a camera's <video> (not one).
    story([
      { inputs: { texture: a }, net: [{ texture: ['a', 12, 8] }, { texture: ['b', 4, 4] }], perfNow: 1000 },
      { inputs: { texture: b }, perfNow: 1010 },
      { inputs: { texture: b }, perfNow: 1033 },
      { inputs: { texture: b }, perfNow: 1034 },
      { inputs: { texture: a }, perfNow: 1034 + 1000 / 30 },
      { inputs: { texture: b }, perfNow: 1100 },
      { inputs: { texture: null }, perfNow: 1200 },
      { inputs: { texture: a }, perfNow: 1210 },
      { inputs: {}, perfNow: 1300 },
      { inputs: { texture: 5 } },
      { inputs: { texture: 'x' } },
      { inputs: { texture: { image: { width: 2 } } } },
      { inputs: { texture: { $video: [640, 480] } } },
      { inputs: { texture: b } },
    ]),
    // Stop and Play: the next frame draws again.
    story([
      { inputs: { texture: a }, net: [{ texture: ['a', 12, 8] }], perfNow: 1000 },
      { inputs: { texture: a }, perfNow: 1001 },
      { inputs: { texture: a }, stop: true, perfNow: 1002 },
      { inputs: { texture: a }, perfNow: 1003 },
    ]),
  ],
})
