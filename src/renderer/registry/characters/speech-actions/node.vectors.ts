/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). Here only
 * its library, loaded before a recording runs, as a running flow has it once loaded (the node
 * waits its first frame for it otherwise).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { loadAct } from '@latch/engine-ts/nodes/characters/speech-actions'

export default defineVectors({
  prepare: () => loadAct(),
})
