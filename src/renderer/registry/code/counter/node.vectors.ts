/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, steps } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    steps({ min: 0, max: 5, step: 2, wrap: false }, [1, 0, 1, 0, 1, 0, 1, 0].map((increment) => ({ increment }))),
    steps({ min: 0, max: 5, step: 2, wrap: true }, [1, 0, 1, 0, 1, 0, 1, 0].map((increment) => ({ increment, decrement: 0 }))),
    steps({ min: 10, max: -10, step: '2', wrap: 'yes' }, [{ decrement: 1 }, { decrement: 0 }, { decrement: [0, 1] }, { decrement: [0, 0], set: 3 }, { set: 3 }, { set: '3', increment: 1 }, { set: 'x', increment: 0, reset: 1 }, { set: 99, reset: 0 }]),
    steps({ min: 0, max: 100, step: 1, wrap: false }, [{ step: 5, increment: 1 }, { step: '2.5', increment: 0 }, { step: '2.5', increment: 1 }, { step: null, increment: 0 }, { step: true, increment: 1 }, { step: NaN, increment: 0 }, { step: -7, decrement: 1 }]),
    steps({ min: NaN, max: '50', step: 1, wrap: false }, [{ increment: 1 }, { increment: 0, set: -5 }, { set: 75 }, { set: [3] }]),
  ],
})
