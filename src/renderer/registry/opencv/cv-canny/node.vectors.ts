/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Canny over
 * a story texture through the OpenCV service, whose worker runs the real opencv.js on each frame
 * (tests/helpers/fakeCv.ts), in the stories every OpenCV node has (tests/helpers/cvStories.ts).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { cvStories } from '../../../../../tests/helpers/cvStories'

export default defineVectors({
  net: cvStories([{}, {'lowThreshold': 10, 'highThreshold': 40}, {'lowThreshold': 120, 'highThreshold': 60}, {'lowThreshold': 0, 'highThreshold': 255}]),
})
