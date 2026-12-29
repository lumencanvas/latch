/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, steps } from '../../../../../tests/helpers/vectorScenarios'

const expressions = [
  'sin(t) * a + b', 'pow(a, b) + sqrt(c) - log(d)', 'mod(-a, 3) + fract(b) + step(0.5, c)',
  'smoothstep(0, 1, a) * lerp(b, c, 0.25)', 'clamp(a * 100, -1, 1)', 'PI * E', 'abs(min(a, b, c)) + max()',
  'floor(a * 10) / 10 + ceil(b) + round(-2.5)', 'a > b ? a : b', 'a ** 0.5 + exp(b) + cos(c) + tan(d)',
  '"text"', 'a + "1"', 'frame + dt', 'Math.hypot(a, b)', 'undefinedThing', 'a.b.c', 'a +', '(a, b)', '1e400', '-0',
]

export default defineVectors({
  extra: expressions.map((expression) => ({ inputs: { a: 0.7, b: 2, c: 9, d: 3 }, controls: { expression } })),
  sequences: [
    steps({ expression: 'a * 2' }, [{ a: 1 }, { a: '3' }, { a: null }, { a: [4] }, { a: { x: 1 } }]),
    [
      { inputs: { a: 2 }, controls: { expression: 'a + 1' } },
      { inputs: { a: 2 }, controls: { expression: 'a +' } },
      { inputs: { a: 2 }, controls: { expression: 'a * 3' } },
    ],
  ],
})
