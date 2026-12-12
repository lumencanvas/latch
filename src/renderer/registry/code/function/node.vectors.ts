/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, steps } from '../../../../../tests/helpers/vectorScenarios'

/** Node code that leans on the language itself: what QuickJS must do as V8 does. */
const snippets = [
  // Numbers as text, and arithmetic corners.
  'return [0.1 + 0.2, 1e21, 1e-7, -0, 2 ** 53 + 1, (123.456).toFixed(1), (0.000001234).toPrecision(2), (255).toString(16), String(-1e-7)]',
  'return [parseInt("08"), parseFloat("3.14abc"), Number(""), Number(" 12 "), +"0x1f", Math.round(-0.5), Math.max(), Math.min(), 7 % -3, -7 % 3]',
  'return [Math.sin(inputs.a), Math.cos(1), Math.tan(2), Math.exp(3), Math.log(10), Math.pow(1.1, 7.3), Math.atan2(1, 3), Math.hypot(3, 4), Math.sqrt(2), Math.cbrt(27), 2 ** 0.5]',
  // Strings.
  'return ["abc".padStart(6, "-"), "a,b,,c".split(","), " x ".trim(), "Hello".replace(/l/g, "L"), "é€😀".length, [..."é€😀"].length, "abc".at(-1), "x".repeat(3)]',
  'return ["b", "a", "C"].sort().concat([10, 9, 1].sort(), [3, 1, 2].sort((x, y) => x - y))',
  'return JSON.stringify({ b: 1, a: [1, { c: null }], u: undefined, n: NaN, d: -0 })',
  'return JSON.parse(\'{"b":1,"2":2,"a":3,"1":4}\')',
  'return { list: Object.keys({ b: 1, 2: 2, a: 3, 1: 4 }), entries: Object.entries({ x: 1, y: [2] }) }',
  'return /(\\d+)-(\\d+)/.exec("a 12-34 b").slice(0, 3).concat("aXbXc".split(/x/i))',
  'return [typeof inputs.a, typeof inputs.missing, Array.isArray(inputs.b), inputs.c ?? "none", controls.code === undefined]',
  'const o = { get v() { return 42 } }; return o',
  'return [1, 2, 3].map((x) => x * 2).filter((x) => x > 2).reduce((s, x) => s + x, 0)',
  'return new Array(3).fill(0).map((_, i) => i * i)',
  'return [lerp(0, 10, 0.25), clamp(5, 0, 1), map(5, 0, 10, 100, 200), time, deltaTime, frame]',
  'let s = 0; for (const k in { a: 1, b: 2 }) s += k.length; return s',
  'return [Number.MAX_SAFE_INTEGER + 2, 0.1 * 3, 1 / 3, 100 / 3, 2 / 3 * 3, 5e-324, 1.7976931348623157e308 * 10]',
  'return [String(123456789012345680000), String(0.000001), String(1.5e-10), (1e21).toFixed(2), (1.005).toFixed(2), (-1.5).toFixed(0)]',
  // Outputs: several, arrays, nothing.
  'return { x: 1, y: "two", z: [3], result: 9 }',
  'return [inputs.a, inputs.b]',
  'inputs.a',
  'return undefined',
  'return null',
  // Errors.
  'return null.x',
  'return missingName + 1',
  'throw "plain"',
  'throw { message: "obj" }',
  'throw new RangeError("range")',
  'return (',
  'return inputs.a.b.c',
  'return JSON.parse("{bad")',
]

export default defineVectors({
  extra: snippets.map((code) => ({ inputs: { a: 0.5, b: [1, 2], c: null }, controls: { code } })),
  sequences: [
    // State across frames, and what the state holds is the same object.
    steps({ code: 'const n = getState("n", 0) + 1; setState("n", n); const l = getState("l", []); l.push(n); setState("l", l); return { n, l: l.slice() }' }, [{}, {}, {}, {}]),
    // Changing the code recompiles; state survives the change.
    [
      { inputs: { a: 1 }, controls: { code: 'setState("k", inputs.a); return 1' } },
      { inputs: { a: 2 }, controls: { code: 'return getState("k") * 10' } },
      { inputs: { a: 3 }, controls: { code: 'return (' } },
      { inputs: { a: 4 }, controls: { code: 'return getState("k") + inputs.a' } },
    ],
    // Random draws and the clock, through the recorded sources.
    steps({ code: 'return [Math.random(), Math.random() < 2, typeof Date.now(), performance.now() >= 0]' }, [{}, {}, {}]),
  ],
})
