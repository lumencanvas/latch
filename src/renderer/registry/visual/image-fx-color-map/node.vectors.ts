/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): its palettes
 * into a `color[]` uniform through `runImageFx`, on the scripted renderer (tests/helpers/fakeGfx.ts).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import type { Step } from '../../../../../tests/helpers/vectorScenarios'

const C = { palette: 'viridis', u_colors: ['#000000', '#5b2a86', '#e0457b', '#ffd166', '#ffffff'], u_offset: 0, u_repeat: 1, u_mix: 1 }
const at = (controls: Record<string, unknown>, inputs: Record<string, unknown> = {}): Step => ({
  inputs: { source: { $texture: 'cam' }, ...inputs },
  controls: { ...C, ...controls },
})

export default defineVectors({
  net: [
    // A named palette (its [r, g, b] stops), Custom (the colours: #rgb, #rrggbb, [r, g, b], text and
    // junk dropped, padded with the last; more than eight cut to eight, `_count` too), none left
    // (the default colours), a palette named like Object.prototype's own keys, wired uniforms (text, a null falling
    // through to the control), a number and a blank for the palette.
    [
      { ...at({}), net: [{ texture: ['cam', 200, 100] }] },
      at({ palette: 'rainbow' }),
      at({ palette: 'custom' }),
      at({ palette: 'custom', u_colors: ['#f00', ' #00FF00 ', [0.5, 2, '3'], 'red', null, '#12345', [1, 2]] }),
      at({ palette: 'custom', u_colors: Array.from({ length: 10 }, (_, i) => `#${String(i).repeat(6)}`) }),
      at({ palette: 'custom', u_colors: ['nope', 7] }),
      at({ palette: 'custom', u_colors: '#ff0000' }),
      // Custom colours set, which a palette name never reaches: Object.prototype's members are there
      // (so the colours are replaced) but aren't lists (so the defaults are used).
      at({ palette: 'toString', u_colors: ['#f00'] }),
      at({ palette: '__proto__', u_colors: ['#0f0'] }),
      at({ palette: 'nope', u_colors: ['#00f'] }),
      at({ palette: 'custom', u_repeat: 4 }, { u_mix: '0.5', u_repeat: null }),
      at({ palette: 3 }),
      at({ palette: '' }),
    ],
  ],
})
