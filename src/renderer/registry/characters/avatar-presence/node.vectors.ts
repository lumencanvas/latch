/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). Alive needs
 * an Avatar wired in, so its stories are flows: native/flows/alive.latch. Here only the library,
 * loaded before a recorded flow runs, as a running flow has it after its first frame with Alive.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { loadPresence } from '@latch/engine-ts/nodes/characters/avatar-presence'

export default defineVectors({
  prepare: () => loadPresence(),
})
