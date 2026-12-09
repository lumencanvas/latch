import { describe, it, expect } from 'vitest'
import { monochrome } from '@/services/ble/escpos/escpos'

/** Build an RGBA buffer from a grayscale value function (0=black..255=white). */
function rgbaFrom(width: number, height: number, gray: (x: number, y: number) => number, alpha = 255): Uint8ClampedArray {
  const d = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4
    const g = gray(x, y)
    d[i] = d[i + 1] = d[i + 2] = g
    d[i + 3] = alpha
  }
  return d
}

describe('monochrome', () => {
  it('threshold: pixels darker than the threshold become black (1)', () => {
    const rgba = rgbaFrom(4, 1, (x) => (x < 2 ? 0 : 255)) // black, black, white, white
    const m = monochrome(rgba, 4, 1, 'threshold', 128)
    expect(Array.from(m)).toEqual([1, 1, 0, 0])
  })

  it('composites transparent pixels over white (transparent → not printed)', () => {
    const rgba = rgbaFrom(2, 1, () => 0, 0) // fully black but alpha 0
    expect(Array.from(monochrome(rgba, 2, 1, 'threshold', 128))).toEqual([0, 0])
  })

  it('floyd/atkinson preserve overall ink on a mid-grey field (≈ area coverage)', () => {
    // A 50 % grey field should dither to ≈ half black pixels.
    const rgba = rgbaFrom(32, 32, () => 128)
    for (const mode of ['floyd', 'atkinson'] as const) {
      const m = monochrome(rgba, 32, 32, mode, 128)
      const black = m.reduce((s, v) => s + v, 0)
      expect(black).toBeGreaterThan(32 * 32 * 0.25)
      expect(black).toBeLessThan(32 * 32 * 0.75)
    }
  })

  it('a pure white field prints nothing; a pure black field prints everything', () => {
    expect(monochrome(rgbaFrom(16, 16, () => 255), 16, 16, 'floyd').reduce((s, v) => s + v, 0)).toBe(0)
    expect(monochrome(rgbaFrom(16, 16, () => 0), 16, 16, 'floyd').reduce((s, v) => s + v, 0)).toBe(16 * 16)
  })
})
