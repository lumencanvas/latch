/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): corner
 * detection over a story texture through the OpenCV service, whose worker runs the real opencv.js
 * on each frame (tests/helpers/fakeCv.ts), in the stories every OpenCV node has
 * (tests/helpers/cvStories.ts).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { cvStories } from '../../../../../tests/helpers/cvStories'

export default defineVectors({
  net: cvStories([
    {},
    { maxCorners: 500, quality: 0.0001, minDistance: 0.2, radius: 1 },
    { maxCorners: 3.4, quality: 2, minDistance: 30, radius: 14.6, color: '#00ffaa' },
    { maxCorners: 0, quality: 0.05, minDistance: 4, radius: 0, color: '' },
    { maxCorners: 40, quality: 0.02, minDistance: 2, radius: 25, color: 'nope' },
  ]),
})
