/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, steps } from '../../../../../tests/helpers/vectorScenarios'
import { loadFormat } from '@/services/data/formats'

// Quoting, delimiters guessed or given, ragged and unterminated rows, CRLF, blank lines, and the
// values papaparse's typing turns into numbers and booleans (or doesn't).
const texts = [
  'a,b,c\n1,2,3\n4,5,6',
  'name,age\n"Smith, J",42\n"Quote ""x""",  7\n',
  'x;y\n1;2',
  'a\tb\n1\t2',
  'n,v\n1e3,0x10\n 12 ,true\nTRUE,\nnull,-0\n.5,1.\n9007199254740993,1_000\n-1.5e-7,Infinity',
  'a,b\n1,2,3\n4',
  '"unterminated,1\n2,3',
  '\n\n',
  'a,b\r\n1,2\r\n',
  'é,ü\n€,😀',
  'a,a,b\n1,2,3',
  ',\n,',
]

// Rows to write: objects with different keys, arrays, a lone object or value, and awkward cells.
const data = [
  [{ a: 1, b: 'x' }, { a: 2, c: true }],
  [[1, 2], [3, 'a,b']],
  { a: 1 },
  'str',
  7,
  [],
  [{ q: 'say "hi"', n: null, u: undefined, d: -0, e: 1e21, f: 0.1 + 0.2, nl: 'a\nb' }],
  [{ nested: { x: 1 }, list: [1, 2] }],
  [null, [1], 'x'],
]

export default defineVectors({
  prepare: () => loadFormat('csv'),
  extra: [
    ...texts.flatMap((text) =>
      [true, false].flatMap((header) =>
        [true, false].flatMap((typed) => ['', ',', ';'].map((delimiter) => ({ inputs: {}, controls: { text, header, typed, delimiter } }))),
      ),
    ),
    ...data.flatMap((d) => [true, false].flatMap((header) => ['', ';', '\t'].map((delimiter) => ({ inputs: { data: d }, controls: { header, delimiter } })))),
    // Text on the input over the control's, and both directions at once.
    { inputs: { text: 'k\n1' }, controls: { text: 'j\n2' } },
    { inputs: { text: 'a,b\n1,2', data: [{ z: 1 }] }, controls: {} },
  ],
  sequences: [
    // A result is kept while its inputs are the same, and made again when one changes.
    steps({ text: 'a\n1' }, [{}, {}, { data: [{ a: 1 }] }, { data: [{ a: 1 }] }, {}]),
    [
      { inputs: {}, controls: { text: 'a\n1', typed: true } },
      { inputs: {}, controls: { text: 'a\n1', typed: false } },
      { inputs: {}, controls: { text: 'a\n1', typed: false, header: false } },
      { inputs: {}, controls: { text: 'a\n1', typed: false, header: false, delimiter: ';' } },
      { inputs: {}, controls: { text: '', typed: false } },
    ],
    // A reading error first, then a writing one: the reading error wins while there is one.
    [
      { inputs: { text: '"open,1', data: [{ a: 1 }] }, controls: {} },
      { inputs: { text: 'a\n1', data: [{ a: 1 }] }, controls: {} },
      { inputs: { text: undefined, data: undefined }, controls: { text: 'b\n2' } },
    ],
  ],
})
