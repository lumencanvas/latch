/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, steps } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    steps({ frames: 2 }, ['a', 'b', 'c', undefined, 'e', 'f'].map((input) => ({ input }))),
    steps({ frames: 0 }, [1, 2, 3].map((input) => ({ input }))),
    steps({ frames: '3' }, [1, 2, 3, 4].map((input) => ({ input }))),
    steps({ frames: 2.9 }, [{ input: 1 }, { input: 2 }, {}, { input: 4 }]),
    steps({ frames: -4 }, [1, 2].map((input) => ({ input }))),
  ],
})
