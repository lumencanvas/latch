/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, steps } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    steps({ loop: false }, Array.from({ length: 6 }, () => ({ array: [10, 20, 30] }))),
    steps({ loop: true }, Array.from({ length: 7 }, () => ({ array: ['a', NaN, { k: [1] }] }))),
    steps({ loop: false }, [{ array: [1, 2, 3], next: 1 }, { array: [1, 2, 3], next: 0 }, { array: [1, 2, 3], next: 1 }, { array: [1, 2, 3], next: 1, reset: 1 }, { array: [1, 2, 3], next: 0, reset: 0 }, { array: [1, 2, 3], next: 1, reset: 1 }, { array: [1, 2, 4], next: 0 }, { array: [1, 2, 4], next: 1 }]),
    steps({ loop: true }, [{ array: 'solo' }, { array: 'solo' }, { array: null }, { array: { a: 1 } }, { array: { a: 1 } }, { array: [] }, { array: [7] }]),
    steps({ loop: false }, [{ array: [1, 2], next: undefined }, { array: [1, 2], next: 1 }, { array: [1, 2], next: 0 }, { array: [1, 2], next: 1 }, { array: [1, 2], next: 0 }, { array: [1, 2], next: 1 }]),
  ],
})
