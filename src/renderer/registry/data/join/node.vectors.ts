/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, steps } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    steps({ count: 3 }, ['a', 'a', 'b', null, 'c', 'd', 'e', 'f', 'g'].map((item) => ({ item }))),
    steps({ count: 0 }, [{ item: 1, add: 1 }, { item: 1, add: 0 }, { item: 1, add: 1 }, { item: 2, add: 1, flush: 1 }, { item: 3, add: 0, reset: 1 }, { item: 3, add: 1 }, { item: 3, add: 0, flush: 0 }, { item: 3, add: 0, flush: 1 }]),
    // Finish high as the count is reached: read the frame after.
    steps({ count: 2 }, [{ item: 'a' }, { item: 'b', flush: 1 }, { item: 'c', flush: 1 }, { item: 'd', flush: 0 }, { item: 'd', flush: 1 }]),
    steps({ count: 2 }, [{ item: undefined, add: 1 }, { item: 'z', add: 0 }, { item: 'z', add: 1 }, { item: 'z', add: 0, reset: 1 }, { item: 'z', add: 1 }]),
  ],
})
