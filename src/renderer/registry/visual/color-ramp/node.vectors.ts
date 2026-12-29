/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): every
 * palette across its stops, Reverse, the custom gradient's colours, and palette names that aren't
 * one (a name a plain object inherits throws in the app, and does natively).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const palettes = ['viridis', 'rainbow', 'heat', 'fire', 'ice', 'cool', 'grayscale']
const ts = [-1, 0, 0.1, 1 / 6, 0.25, 1 / 3, 0.5, 2 / 3, 0.75, 0.9, 0.999, 1, 2, '0.4', 'x', null]

export default defineVectors({
  extra: [
    ...palettes.flatMap((preset) => ts.map((t) => ({ inputs: { t }, controls: { preset } }))),
    ...palettes.map((preset) => ({ inputs: { t: 0.3 }, controls: { preset, reverse: true } })),
    // Reverse is read for truthiness.
    ...[1, 0, 'yes', '', null, [], {}].map((reverse) => ({ inputs: { t: 0.2 }, controls: { preset: 'heat', reverse } })),
    // Custom: two colours (four channels, three, too few, not numbers, not a list).
    { inputs: { t: 0.25, colorA: [1, 0, 0, 1], colorB: [0, 0, 1, 1] }, controls: { preset: 'custom' } },
    { inputs: { t: 0.5, colorA: [0.2, 0.4, 0.6], colorB: [1, 1, 1] }, controls: { preset: 'custom', reverse: true } },
    { inputs: { t: 0.5, colorA: [1, 0], colorB: 'red' }, controls: { preset: 'custom' } },
    { inputs: { t: 0.5, colorA: ['0.5', null, true, 9], colorB: [NaN, -0, {}] }, controls: { preset: 'custom' } },
    // `Number(v) || 0` turns -0 into 0, which shows where -0 + -0 would stay -0.
    { inputs: { t: 0, colorA: [-0, -0, -0], colorB: [-1, -1, -1] }, controls: { preset: 'custom' } },
    { inputs: { t: 0.7 }, controls: { preset: 'custom' } },
    // Names that aren't a palette: by their string, else viridis.
    ...[['heat'], 3, true, {}, 'Custom', 'nope', ''].map((preset) => ({ inputs: { t: 0.6 }, controls: { preset } })),
    // Names a plain object inherits: a function (or the prototype) as the stops, which throws.
    ...['toString', 'constructor', '__proto__', 'valueOf', 'hasOwnProperty', '__defineGetter__', 'toLocaleString'].map(
      (preset) => ({ inputs: { t: 0.6 }, controls: { preset } }),
    ),
  ],
})
