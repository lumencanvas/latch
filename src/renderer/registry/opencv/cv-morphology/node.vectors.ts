/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): the morphology over
 * a story texture through the OpenCV service, whose worker runs the real opencv.js on each frame
 * (tests/helpers/fakeCv.ts), in the stories every OpenCV node has (tests/helpers/cvStories.ts).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { cvStories } from '../../../../../tests/helpers/cvStories'

export default defineVectors({
  net: cvStories([{}, {'operation': 'erode', 'kernel': 5, 'iterations': 2}, {'operation': 'open', 'kernel': 2}, {'operation': 'close', 'iterations': 0}, {'operation': 'gradient', 'kernel': 7, 'iterations': 2.6}, {'operation': 'tophat'}]),
})
