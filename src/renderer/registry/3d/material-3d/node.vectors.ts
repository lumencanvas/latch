/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const grid = { $texture: 'grid' }

// Wired colours as Color and Color Ramp send them, and as text: 0–1, whole 0–255, out of range,
// short and long hex in either case and padded, and what isn't one (the control's colour then).
const WIRED: unknown[] = [
  [1, 0.5, 0], { r: 0.2, g: 0.4, b: 0.6 }, [255, 128, 0], '#ABC', ' #AbCdEf ', 'abc', [0.5, 2, 0.25],
  [1.5, 2, 3], [300, -5, 128, 0.5], 'zzz', [NaN, 1, 1], { r: '1', g: '0', b: '0.5' }, [0.3, 0.3], null,
]

export default defineVectors({
  sequences: [
    // A change of type makes a new material; the same type again updates the one it has.
    ['standard', 'basic', 'basic', 'phong', 'physical', 'standard', 'physical', 'bogus'].map((type, f) => ({
      inputs: { color: WIRED[f], emissive: WIRED[WIRED.length - 1 - f], colorMap: f % 3 === 1 ? undefined : grid, normalMap: grid },
      controls: { type, opacity: f % 2 ? 0.5 : 1, side: ['front', 'back', 'double'][f % 3] },
    })),
    WIRED.map((color, f) => ({ inputs: { color, emissive: color }, controls: { type: f % 2 ? 'physical' : 'phong', emissiveIntensity: f } })),
  ],
})
