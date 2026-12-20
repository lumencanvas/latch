/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): the blur over
 * a story texture through the OpenCV service, whose worker runs the real opencv.js on each frame
 * (tests/helpers/fakeCv.ts), in the stories every OpenCV node has (tests/helpers/cvStories.ts).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { cvStories } from '../../../../../tests/helpers/cvStories'

export default defineVectors({
  net: cvStories([{}, {'kernel': 1}, {'kernel': 4}, {'mode': 'median', 'kernel': 1}, {'mode': 'median', 'kernel': 7}, {'kernel': 21}, {'mode': 'box', 'kernel': 3.4}]),
})
