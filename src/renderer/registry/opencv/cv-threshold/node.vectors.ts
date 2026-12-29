/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): the
 * threshold (binary, Otsu's, adaptive) over a story texture through the OpenCV service, whose
 * worker runs the real opencv.js on each frame (tests/helpers/fakeCv.ts), in the stories every
 * OpenCV node has (tests/helpers/cvStories.ts).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { cvStories } from '../../../../../tests/helpers/cvStories'

export default defineVectors({
  net: cvStories([
    {},
    { threshold: 60, invert: true },
    { mode: 'otsu' },
    { mode: 'otsu', invert: true },
    { mode: 'adaptive' },
    { mode: 'adaptive', blockSize: 4, c: -3 },
    { mode: 'adaptive', blockSize: 1, c: 0.5, invert: true },
    { mode: 'adaptive', blockSize: 25.6, c: 7 },
    { mode: 'other', threshold: 300 },
  ]),
})
