/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, steps } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    // Unwired Add: each change of Item, with a sliding window.
    steps({ size: 3, interval: 0, overlap: 1 }, ['a', 'b', 'b', 'a', 'c', 'd', null, 'e', 'f', 'g'].map((item) => ({ item }))),
    // Wired Add counts repeats; an Add with no Item adds nothing.
    steps({ size: 2, interval: 0, overlap: 0 }, [1, 0, 1, 0, 1, 1, 0, 1].map((add, f) => ({ item: f === 4 ? undefined : 'x', add }))),
    // The time limit: 0.2 s after 1.0 is 199.99999999999997 ms, not yet due.
    steps({ size: 0, interval: 200, overlap: 0 }, [1, 2, 3, 4, 5, 6, 7].map((item) => ({ item }))),
    steps({ size: 0, interval: 250, overlap: 2 }, [1, 2, 3, 4, 5, 6, 7, 8].map((item) => ({ item }))),
    // Send Now high while full: its edge isn't read until the next frame.
    steps({ size: 3, interval: 0, overlap: 0 }, [{ item: 1 }, { item: 2 }, { item: 3, flush: 1 }, { item: 4, flush: 1 }, { item: 5, flush: 0 }, { item: 6, flush: 1 }]),
    steps({ size: 2, interval: 0, overlap: 5 }, [{ item: 1 }, { item: 2, flush: 1 }, { item: 3, flush: 1 }, { item: 4, flush: 0 }, { item: 4, flush: 1 }, { flush: 1 }]),
    steps({ size: 0, interval: 0, overlap: 1 }, [{ flush: 1 }, { item: 'q', flush: 0 }, { item: 'r', flush: 1 }, { item: 'r', flush: 0 }, { item: 's', flush: 1 }]),
  ],
})
