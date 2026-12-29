/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): dense
 * optical flow over a story texture through the OpenCV service, whose worker runs the real
 * opencv.js on each frame (tests/helpers/fakeCv.ts), in the stories every OpenCV node has
 * (tests/helpers/cvStories.ts): its first frame and each new size pass through, later ones
 * compare with the last.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { cvStories } from '../../../../../tests/helpers/cvStories'

export default defineVectors({
  net: cvStories([{}, { winSize: 2.4, levels: 0 }, { winSize: 9, levels: 6.6 }, { winSize: 31, levels: 1 }]),
})
