/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Blend on the
 * shared `_blend` effect material (tests/helpers/fakeGfx.ts logs it as WebGL takes it).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const a = { $texture: 'a' }
const b = { $texture: 'b' }

export default defineVectors({
  net: [
    // Neither side, one side (passed through as it is), a side that isn't a texture (as if
    // absent), both (at A's size), a falsy A.
    [
      { inputs: {}, controls: {}, net: [{ texture: ['a', 320, 240] }, { texture: ['b', 64, 64] }] },
      { inputs: { a }, controls: {} },
      { inputs: { b }, controls: {} },
      { inputs: { a: 5, b }, controls: {} },
      { inputs: { a, b }, controls: {} },
      { inputs: { a: 0, b }, controls: {} },
      { inputs: { a: b, b: a }, controls: {} },
    ],
    // Modes through `modeMap[mode] ?? 0`: each kind of key, an inherited one (a function: 0 to
    // WebGL), a number, an array (its string), null (normal). Mix raw.
    [
      { inputs: { a, b }, controls: { mode: 'add' }, net: [{ texture: ['a', 32, 16] }, { texture: ['b', 8, 8] }] },
      { inputs: { a, b }, controls: { mode: 'over' } },
      { inputs: { a, b }, controls: { mode: 'nope' } },
      { inputs: { a, b }, controls: { mode: 'toString' } },
      { inputs: { a, b }, controls: { mode: '__proto__' } },
      { inputs: { a, b }, controls: { mode: 2 } },
      { inputs: { a, b }, controls: { mode: ['screen'] } },
      { inputs: { a, b }, controls: { mode: null } },
      { inputs: { a, b }, controls: { mode: 'color-burn', mix: '0.25' } },
      { inputs: { a, b }, controls: { mix: [0.5] } },
      { inputs: { a, b }, controls: { mix: true } },
      { inputs: { a, b }, controls: { mix: {} } },
      { inputs: { a, b, mix: 0.9 }, controls: { mix: 0.1 } },
      { inputs: { a, b, mix: null }, controls: { mix: 0.1 } },
    ],
    // The material failing, then the context lost and back.
    [
      { inputs: { a, b }, controls: {}, net: [{ texture: ['a', 4, 4] }, { texture: ['b', 4, 4] }, { gfxCompileFail: 'ERROR: blend' }] },
      { inputs: { a, b }, controls: {} },
      { inputs: { a, b }, controls: {}, net: [{ gfxLost: true }] },
      { inputs: { a, b }, controls: {}, net: [{ gfxLost: false }] },
    ],
  ],
})
