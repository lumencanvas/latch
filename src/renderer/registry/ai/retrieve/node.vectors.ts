/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const corpus = [
  { id: 'a', vector: [1, 0, 0], text: 'apples' },
  { id: 'b', vector: [0.9, 0.1, 0], text: 'pears' },
  { id: 'c', vector: [0, 1, 0], text: 'boats' },
  { vector: [-1, 0, 0], text: 'not apples' },
  { id: null, vector: [0, 0, 0], text: 'nothing' },
  { id: 0, vector: [0.5, 0.5, 0.5] },
]

// Documents of every shape: what isn't a document scores 0 under its index.
const odd = [null, 7, 'word', [1, 0, 0], { vector: 'no' }, { vector: [1, 0] }, { id: { k: 1 }, vector: [1, 0, 0], text: 5 }, undefined, { text: '' }]

// Scores that are NaN (an undefined or a word in a vector) compare as equal to everything, so the
// order is V8's sort's own: 80 documents take it past binary insertion into merges.
const many = Array.from({ length: 80 }, (_, i) => ({
  id: `d${i}`,
  vector: [i % 7 === 0 ? undefined : ((i * 37) % 11) - 5, i % 5 === 0 ? 'x' : 1, (i * 13) % 4],
  text: `t${i}`,
}))

export default defineVectors({
  extra: [
    ...[1, 2, 3, 10].map((topK) => ({ inputs: { corpus, query: [1, 0, 0] }, controls: { topK } })),
    { inputs: { corpus, query: [0, 1, 0] }, controls: {} },
    // Top K as any raw value: a string, a word (NaN: none), 0 and below (1), a fraction, ∞, a boolean, null.
    ...['2', 'abc', 0, -5, 2.7, Infinity, true, null].map((topK) => ({ inputs: { corpus, query: [1, 0, 0] }, controls: { topK } })),
    { inputs: { corpus: odd, query: [1, 0, 0] }, controls: { topK: 20 } },
    // A query of strings multiplies as numbers; one of another length scores 0.
    { inputs: { corpus, query: ['1', '0', '0'] }, controls: { topK: 4 } },
    { inputs: { corpus, query: [1, 0] }, controls: { topK: 4 } },
    { inputs: { corpus, query: [1, undefined, 0] }, controls: { topK: 6 } },
    // Nothing to rank.
    { inputs: { corpus, query: [] }, controls: {} },
    { inputs: { corpus, query: 'apples' }, controls: {} },
    { inputs: { corpus: { a: 1 }, query: [1, 0, 0] }, controls: {} },
    { inputs: { corpus: [], query: [1, 0, 0] }, controls: {} },
    ...[3, 40, 80].map((topK) => ({ inputs: { corpus: many, query: [1, 2, 3] }, controls: { topK } })),
    { inputs: { corpus: many, query: [2, undefined, 1] }, controls: { topK: 80 } },
  ],
})
