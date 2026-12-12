/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  extra: [
    // Every object inherits these as functions: the walk finds one and spreads it to {}, so the
    // next key is set on an object, not on a new array.
    { inputs: { object: {}, path: '__lookupSetter__.0', value: 5 }, controls: {} },
    { inputs: { object: {}, path: 'toLocaleString.0', value: 5 }, controls: {} },
    { inputs: { object: { a: { b: 1 }, list: [1, 2, 3] }, path: 'a.c', value: 5 }, controls: {} },
    { inputs: { object: { list: [1, 2, 3] }, path: 'list[1]', value: 'x' }, controls: {} },
    { inputs: { object: { list: [1, 2, 3] }, path: 'list.length', value: 1 }, controls: {} },
    { inputs: { object: { list: [1, 2, 3] }, path: 'list.length', value: '2' }, controls: {} },
    { inputs: { object: { list: [1, 2, 3] }, path: 'list.length', value: 1.5 }, controls: {} },
    { inputs: { object: { list: [1, 2, 3] }, path: 'list.length' }, controls: {} },
    { inputs: { object: { s: 'héllo' }, path: 's.x', value: 1 }, controls: {} },
    { inputs: { object: { n: 5 }, path: 'n.k', value: 1 }, controls: {} },
    { inputs: { object: {} }, controls: { defaultPath: 'toString.0' } },
    { inputs: { object: {}, path: 'a.0.b', value: true }, controls: {} },
    { inputs: { object: {}, path: 'a[0][1]', value: 7 }, controls: {} },
    { inputs: { object: { a: 1 }, path: '__proto__.x', value: 1 }, controls: {} },
    { inputs: { object: { a: 1 }, path: 'a.constructor', value: 1 }, controls: {} },
    { inputs: { object: [1, 2], path: 0, value: 9 }, controls: {} },
    { inputs: { object: [1, 2], path: 1, value: 9 }, controls: {} },
    { inputs: { object: 'abc', path: 'z', value: 1 }, controls: {} },
    { inputs: { object: { b: 1, 2: 'two', a: 0 }, path: '1', value: 'one' }, controls: {} },
    { inputs: { object: { a: 1 }, path: '', value: 1 }, controls: { defaultPath: 'q' } },
    { inputs: { object: { a: 1 }, path: null, value: 1 }, controls: { defaultPath: 'q' } },
  ],
})
