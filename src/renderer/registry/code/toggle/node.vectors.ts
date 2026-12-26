/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, steps } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    steps({ initial: 'yes' }, [{}, { trigger: 1 }, { trigger: 1 }, { trigger: 0 }, { trigger: 1, set: 1 }, { reset: 1 }, { set: 1, reset: 0 }]),
    steps({ initial: 0 }, [{ trigger: 'go' }, { trigger: '' }, { trigger: [] }, { trigger: 0, set: true, reset: true }, {}]),
  ],
})
