/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): MOG2
 * background subtraction over a story texture through the OpenCV service, whose worker runs the
 * real opencv.js on each frame (tests/helpers/fakeCv.ts), in the stories every OpenCV node has
 * (tests/helpers/cvStories.ts): the model learns across frames and starts again at a new size.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { cvStories } from '../../../../../tests/helpers/cvStories'

export default defineVectors({
  net: cvStories([
    {},
    { history: 2.4, varThreshold: 4, detectShadows: false },
    { history: 0, varThreshold: 100, detectShadows: true },
    { history: 30, varThreshold: 1 },
  ]),
})
