/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, steps } from '../../../../../tests/helpers/vectorScenarios'
import { loadFormat } from '@/services/data/formats'

// YAML 1.2's core schema and the yaml library's way with it: anchors, numbers in other bases,
// `.inf`, `yes` (text), block scalars, documents, complex keys, tags it doesn't know, and errors
// with their lines.
const texts = [
  'speed: 2\ncolors: [red, blue]',
  'a: &x 1\nb: *x\nc: [*x, *x]',
  'x: 0o17\ny: 0x1F\nz: .inf\nw: -.Inf\nv: .nan\nu: 1e3\nt: 2001-12-14\ns: yes\nr: ~\nq: 012\np: +1\no: 1_000',
  'key: "unterminated',
  'a:\n  - b\n - c',
  'a: 1\n b: 2',
  '- 1\n- [2, {x: y}]\n- "q\\u00e9"\n- \'it\'\'s\'',
  '---\na: 1\n---\nb: 2',
  'a: !custom x',
  '? [complex]\n: key',
  'long: ' + 'word '.repeat(40),
  'k: |\n  line1\n  line2\n',
  'k: >-\n  folded\n  text\n',
  '{a: 1, a: 2}',
  'x: 1\n\ty: 2',
  '"just a string"',
  '12',
  '   ',
  '# only a comment',
  'a: &a [*a]',
  '__proto__: 1\nconstructor: 2',
  'list:\n  - name: one\n    tags: [a, b]\n  - name: two\n    nested: {deep: {deeper: true}}',
]

const data = [
  { speed: 2, colors: ['red', 'blue'] },
  { s: 'yes', t: 'true', n: '12', e: '', sp: ' lead', c: 'a: b', h: '#x', nl: 'a\nb', u: 'é😀', q: "it's", dq: 'say "x"', star: '*x', amp: '&y' },
  { n: -0, nan: NaN, inf: -Infinity, big: 1e21, small: 1e-7, f: 0.1 + 0.2, i: 2 ** 53 + 2 },
  { long: 'word '.repeat(40).trim() },
  [[1, [2, [3]]], {}, []],
  { u: undefined, nul: null, nested: { a: { b: { c: 1 } } } },
  'plain',
  42,
  true,
  [{ a: 1, b: 2 }, { c: 3 }],
  { 'key with: colon': 1, '': 2, '123': 3 },
]

export default defineVectors({
  prepare: () => loadFormat('yaml'),
  extra: [
    ...texts.map((text) => ({ inputs: {}, controls: { text } })),
    ...data.map((d) => ({ inputs: { data: d }, controls: {} })),
    { inputs: { text: 'k: 1' }, controls: { text: 'j: 2' } },
    { inputs: { text: 'a: [', data: { b: 1 } }, controls: {} },
  ],
  sequences: [
    steps({ text: 'a: 1' }, [{}, {}, { data: { a: 1 } }, { text: 'b: 2' }, { text: ' ' }]),
    [
      { inputs: { text: 'bad: [' }, controls: {} },
      { inputs: { text: 'good: 1' }, controls: {} },
      { inputs: { text: undefined }, controls: { text: 'c: 3' } },
    ],
  ],
})
