/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, steps } from '../../../../../tests/helpers/vectorScenarios'
import { loadFormat } from '@/services/data/formats'

// Attributes (typed), repeated elements, entities, CDATA, empty elements, numbers fast-xml-parser
// types or leaves, declarations, and the validator's errors with their lines.
const texts = [
  '<a x="1"><b>hi</b><b>2</b></a>',
  '<root><item id="007" on="true">5</item><t>&amp;&lt;&#65;&#x42;&quot;</t></root>',
  '<a><![CDATA[<raw> & stuff]]></a>',
  '<a><b></a>',
  '<a x=1/>',
  'not xml',
  '<?xml version="1.0"?><r>  spaced  </r>',
  '<r><e/><e></e><n>1.50</n><m>0x10</m><big>12345678901234567890</big><neg>-0</neg><exp>1e3</exp></r>',
  '<a>text<b>mixed</b>tail</a>',
  '<feed><entry><title>One</title></entry><entry><title>Two</title></entry></feed>',
  '<a xmlns:x="u"><x:b x:c="d">e</x:b></a>',
  '<!-- note --><a>1</a>',
  '<a></a><b></b>',
  '   ',
  '<a>&unknown;</a>',
]

const data = [
  { a: { '@x': 1, b: ['hi', 2] } },
  { r: { '#text': 'a & b', '@k': 'v<"' } },
  { list: [{ i: 1 }, { i: 2 }] },
  { e: '' },
  { n: { deep: { deeper: { x: true, y: null } } } },
  [{ a: 1 }, { b: 2 }],
  'text',
  5,
]

export default defineVectors({
  prepare: () => loadFormat('xml'),
  extra: [
    ...texts.map((text) => ({ inputs: {}, controls: { text } })),
    ...data.flatMap((d) => [true, false].map((pretty) => ({ inputs: { data: d }, controls: { pretty } }))),
    { inputs: { text: '<k>1</k>' }, controls: { text: '<j>2</j>' } },
    { inputs: { text: '<a>', data: { b: 1 } }, controls: {} },
  ],
  sequences: [
    steps({ text: '<a>1</a>' }, [{}, {}, { data: { a: 1 } }, { text: '<b>2</b>' }, { text: ' ' }]),
    [
      { inputs: { data: { a: 1 } }, controls: { pretty: true } },
      { inputs: { data: { a: 1 } }, controls: { pretty: false } },
      { inputs: { data: undefined }, controls: { pretty: false } },
    ],
  ],
})
