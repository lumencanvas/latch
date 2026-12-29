/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). Motion
 * needs an Avatar wired in, so its stories are flows: native/flows/motion.latch. Here only its
 * library's wasm, loaded before a recorded flow runs, as a running flow has it once loaded.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  prepare: () => import('@hackbuild/retarget').then((r) => r.load()),
})
