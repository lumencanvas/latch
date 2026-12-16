/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, steps } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    // Adds on Add's rising edge only; a held Add adds once; Clear empties and restarts the ids.
    steps({ maxSize: 0 }, [
      { vector: [1, 0], text: 'one', add: 1 },
      { vector: [0, 1], text: 'two', add: 1 },
      { vector: [0, 1], text: 'two', add: 0 },
      { vector: [0, 1], text: 2, add: 1 },
      { vector: [1, 1], text: { no: 1 }, add: 0 },
      { vector: [1, 1], add: 1 },
      { clear: 1 },
      { clear: 1, vector: [5, 5], text: 'kept?', add: 1 },
      { clear: 0, vector: [5, 5], text: 'after', add: 0 },
      { clear: 0, vector: [5, 5, 5], text: 'new size', add: 1 },
    ]),
    // Another dimension, an empty vector and a non-array are ignored; so is the first after a
    // clear until Add falls and rises again.
    steps({ maxSize: 0 }, [
      { vector: [1, 2, 3], text: 'a', add: 1 },
      { vector: [1, 2], text: 'short', add: 0 },
      { vector: [1, 2], text: 'short', add: 1 },
      { vector: [], text: 'empty', add: 0 },
      { vector: [], text: 'empty', add: 1 },
      { vector: 'abc', text: 'word', add: 0 },
      { vector: 'abc', text: 'word', add: 1 },
      { vector: ['x', null, undefined], text: 'odd', add: 0 },
      { vector: ['x', null, undefined], text: 'odd', add: 1 },
    ]),
    // Max Size keeps the newest; as a string, a fraction (floored: 0.5 is no limit), a word (no
    // limit), negative (none).
    ...[2, '2', 1.9, 0.5, 'abc', -1].map((maxSize) =>
      steps({ maxSize }, [1, 2, 3, 4].flatMap((n) => [{ vector: [n], text: `v${n}`, add: 1 }, { vector: [n], text: `v${n}`, add: 0 }])),
    ),
    // Add and Clear together: cleared first, then added.
    steps({ maxSize: 1 }, [
      { vector: [1], text: 'x', add: 1 },
      { vector: [2], text: 'y', add: 0 },
      { vector: [2], text: 'y', add: 1, clear: 1 },
      { vector: [2, 2], text: 'z', add: 0, clear: 0 },
      { vector: [2, 2], text: 'z', add: 1 },
    ]),
  ],
})
