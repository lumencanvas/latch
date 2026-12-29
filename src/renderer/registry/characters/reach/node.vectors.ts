/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). Reach needs
 * an Avatar wired in, so its stories are flows: native/flows/reach.latch. Here only the library,
 * loaded before a recorded flow runs, as a running flow has it after its first frame with Reach.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { loadIk } from '@latch/engine-ts/shared/characters/ikLib'

export default defineVectors({
  prepare: () => loadIk(),
})
