/**
 * Curves for the `curve` widget and control (node parity plan, E5): points `[x, y]` in 0–1,
 * sorted by x, always starting at x = 0 and ending at x = 1, read by linear interpolation.
 */
export type CurvePoint = [number, number]

export const DEFAULT_CURVE: CurvePoint[] = [[0, 0], [1, 1]]

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** Any saved value → a valid curve (bad points dropped, ends pinned to x = 0 and x = 1). */
export function normalizeCurve(raw: unknown): CurvePoint[] {
  const pts: CurvePoint[] = Array.isArray(raw)
    ? raw
        .filter((p): p is [unknown, unknown] => Array.isArray(p) && p.length >= 2)
        .map(([x, y]) => [Number(x), Number(y)] as CurvePoint)
        .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
        .map(([x, y]) => [clamp01(x), clamp01(y)] as CurvePoint)
        .sort((a, b) => a[0] - b[0])
    : []
  if (pts.length < 2) return DEFAULT_CURVE.map((p) => [...p] as CurvePoint)
  pts[0] = [0, pts[0][1]]
  pts[pts.length - 1] = [1, pts[pts.length - 1][1]]
  return pts
}

/** The curve's value at x (0–1), by linear interpolation between neighbouring points. */
export function evaluateCurve(points: readonly CurvePoint[], x: number): number {
  if (points.length === 0) return clamp01(x)
  const t = clamp01(x)
  if (t <= points[0][0]) return points[0][1]
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i]
    if (t <= x1) {
      const [x0, y0] = points[i - 1]
      return x1 === x0 ? y1 : y0 + ((t - x0) / (x1 - x0)) * (y1 - y0)
    }
  }
  return points[points.length - 1][1]
}
