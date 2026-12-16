/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Text
 * Overlay's canvas calls, which the recorders log at each upload (tests/helpers/fakeCanvas.ts,
 * `gfxCanvas`); `measureText` answers from the fake's formula, so box sizes and placement are the
 * node's logic over that.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }
const big = { $texture: 'big' }

export default defineVectors({
  net: [
    // Nothing wired (black at 1280 × 720), then a source at its size, one wider than 1280 (scaled
    // down), unwired again: the canvas keeps 1280 wide and so stays as it was.
    [
      { inputs: {}, controls: {}, net: [{ texture: ['cam', 640, 480] }, { texture: ['big', 4000, 3000] }] },
      { inputs: { source: cam, value: 7 }, controls: {} },
      { inputs: { source: cam, value: 7 }, controls: {} },
      { inputs: { source: big, value: 8 }, controls: {} },
      { inputs: { value: 9 }, controls: {} },
      { inputs: { source: cam }, controls: {} },
      { inputs: {}, controls: {} },
    ],
    // Every position, with a subtitle and a box, then without each.
    [
      { inputs: { source: cam, value: 1 }, controls: { position: 'top-left', subtitle: 'sub {value2}', box: true }, net: [{ texture: ['cam', 320, 180] }] },
      { inputs: { source: cam, value: 1 }, controls: { position: 'top', subtitle: 'sub', box: true } },
      { inputs: { source: cam, value: 1 }, controls: { position: 'top-right', subtitle: 'sub', box: true } },
      { inputs: { source: cam, value: 1 }, controls: { position: 'center', subtitle: 'a much longer subtitle', box: true } },
      { inputs: { source: cam, value: 1 }, controls: { position: 'bottom-left', subtitle: 'sub', box: true } },
      { inputs: { source: cam, value: 1 }, controls: { position: 'bottom', subtitle: '', box: true } },
      { inputs: { source: cam, value: 1 }, controls: { position: 'bottom-right', subtitle: 'sub', box: false } },
      { inputs: { source: cam, value: 1 }, controls: { position: 'nowhere', subtitle: 'sub', box: true } },
      { inputs: { source: cam, value: 1 }, controls: { position: 'top-left', text: '', subtitle: '' } },
      { inputs: { source: cam }, controls: { position: 'top-left', text: '', subtitle: 'only the subtitle', box: true } },
    ],
    // Values filled in: decimals, rounding, what isn't a number, replacement patterns, both values,
    // wired text and subtitle over the typed ones (a wired non-string doesn't count).
    [
      { inputs: { value: 3.14159, value2: -0.5 }, controls: { text: '{value} / {value2}', decimals: 2 }, net: [] },
      { inputs: { value: 2.5, value2: 1e21 }, controls: { text: '{value} {value2} {value}', decimals: 0 } },
      { inputs: { value: NaN, value2: null }, controls: { text: '[{value}] [{value2}]', decimals: 2.6 } },
      { inputs: { value: [1, 2], value2: { a: 1 } }, controls: { text: '{value}|{value2}', decimals: -3 } },
      { inputs: { value: '$&', value2: '$1$$' }, controls: { text: 'x{value}y{value2}z' } },
      { inputs: { value: 5, text: 'wired {value}', subtitle: 'wired sub {value}' }, controls: { text: 'typed', subtitle: 'typed sub' } },
      { inputs: { value: 5, text: 42, subtitle: true }, controls: { text: 'typed {value}', subtitle: 'typed sub' } },
      { inputs: { value: 5 }, controls: { text: 'no placeholders', decimals: '3' } },
      { inputs: { value: 3.14159, value2: 2 }, controls: { text: '{value}', subtitle: 'sub {value} {value2}', decimals: 2 } },
      // Measured by UTF-16 length: an emoji is two.
      { inputs: { value: 1 }, controls: { text: 'ünï 😀 {value}', subtitle: '😀😀', box: true } },
    ],
    // toFixed takes 0 to 100 digits: past that a number throws and the frame fails (a story ends at
    // its first failing frame), while text needs no digits.
    [
      { inputs: { value: 1.5 }, controls: { text: '{value}', decimals: 100 }, net: [] },
      { inputs: { value: 'text' }, controls: { text: '{value}', decimals: 101 } },
      { inputs: { value: 1.5 }, controls: { text: '{value}', decimals: 101 } },
    ],
    [{ inputs: { value2: -1 }, controls: { text: '{value2}', decimals: 1e21 }, net: [] }],
    // Size scales with the canvas's height; fonts; colours; glow off and on; a size of 0.
    [
      { inputs: { source: cam, value: 1 }, controls: { size: 72, font: 'serif', color: '#ff0000', glow: '#00ff00', glowAmount: 1 }, net: [{ texture: ['cam', 640, 360] }] },
      { inputs: { source: cam, value: 1 }, controls: { size: 12, font: 'sans', glowAmount: 0 } },
      { inputs: { source: cam, value: 1 }, controls: { size: 0, font: 'mono', glowAmount: 0.5 } },
      { inputs: { source: cam, value: 1 }, controls: { size: 36, font: 'comic', glowAmount: -1 } },
      { inputs: { source: cam, value: 1 }, controls: { size: 300, subtitle: 'big', box: true } },
      // A font key every object has is that member, printed into the font.
      { inputs: { source: cam, value: 1 }, controls: { size: 36, font: 'toString' } },
      { inputs: { source: cam, value: 1 }, controls: { font: '__proto__' } },
      { inputs: { source: cam, value: 1 }, controls: { font: 'constructor' } },
      { inputs: { source: cam, value: 1 }, controls: { font: 'hasOwnProperty' } },
    ],
    // A font the canvas rejects (no size it can read) leaves the font as it was: the default, once
    // the last frame's restore has undone its own (the box shows what was measured).
    [
      { inputs: { source: cam, value: 1 }, controls: { size: 36 }, net: [{ texture: ['cam', 640, 480] }] },
      { inputs: { source: cam, value: 1 }, controls: { size: -36, subtitle: 'sub', box: true } },
    ],
    // A texture without a size is read back at 512 a side.
    [
      { inputs: { source: { $texture: 'flat' }, value: 1 }, controls: {}, net: [{ texture: ['flat', 0, 10] }] },
      { inputs: { source: { $texture: 'flat' }, value: 1 }, controls: {}, net: [{ texture: ['flat', 30, 0] }] },
    ],
    // A source that isn't a texture draws black; the context lost and back.
    [
      { inputs: { source: 5, value: 1 }, controls: {}, net: [{ texture: ['cam', 64, 48] }] },
      { inputs: { source: 'cam', value: 1 }, controls: {} },
      { inputs: { source: cam, value: 1 }, controls: {} },
      { inputs: { source: cam, value: 1 }, controls: {}, net: [{ gfxLost: true }] },
      { inputs: { source: cam, value: 1 }, controls: {}, net: [{ gfxLost: false }] },
    ],
  ],
})
