/** Gradient palettes, and a colour from one. */

export type RGB = [number, number, number]

// Named palettes as evenly-spaced RGB stops (0..1). Keep the keys in sync with Color Ramp's
// `preset` options (registry/visual/color-ramp/node.ts).
export const PALETTES: Record<string, RGB[]> = {
  viridis: [[0.27, 0.0, 0.33], [0.23, 0.32, 0.55], [0.13, 0.57, 0.55], [0.37, 0.79, 0.38], [0.99, 0.91, 0.15]],
  rainbow: [[1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1], [1, 0, 1], [1, 0, 0]],
  heat: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [1, 1, 1]],
  fire: [[0, 0, 0], [0.5, 0, 0], [1, 0.3, 0], [1, 0.8, 0.1], [1, 1, 0.85]],
  ice: [[0, 0, 0.1], [0, 0.3, 0.8], [0, 0.8, 1], [0.85, 1, 1]],
  cool: [[0, 1, 1], [1, 0, 1]],
  grayscale: [[0, 0, 0], [1, 1, 1]],
}

// NaN (and anything not a number) is 0: it went through as NaN and indexed no stop, which threw.
export const clamp01 = (v: number): number => (v > 0 ? (v < 1 ? v : 1) : 0)
export const lerp = (a: number, b: number, f: number): number => a + (b - a) * f

/** Sample a list of evenly-spaced RGB stops at t (0..1, clamped). */
export function sampleStops(stops: RGB[], t: number): RGB {
  if (stops.length === 1) return stops[0]
  const x = clamp01(t) * (stops.length - 1)
  const i = Math.min(Math.floor(x), stops.length - 2)
  const f = x - i
  const a = stops[i]
  const b = stops[i + 1]
  return [lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)]
}
