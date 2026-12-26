/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Contours over
 * a story texture through the OpenCV service, whose worker runs the real opencv.js on each frame
 * (tests/helpers/fakeCv.ts), in the stories every OpenCV node has (tests/helpers/cvStories.ts).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { cvStories } from '../../../../../tests/helpers/cvStories'

export default defineVectors({
  net: cvStories([{}, {'threshold': 60, 'minArea': 0, 'lineWidth': 1}, {'threshold': 200, 'minArea': 3, 'lineWidth': 3.6, 'color': '#ff00aa'}, {'threshold': 127, 'minArea': 1, 'lineWidth': 0, 'color': ''}, {'minArea': 0, 'color': 'nope'}]),
})
