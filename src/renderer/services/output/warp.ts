/**
 * Projection-mapping math (parity plan 8.4), kept free of three and the renderer so it is easy to
 * test. Coordinates are the output pointer's: 0–1 across the output, origin at the bottom left.
 */
export type Pt = [number, number]

/** Corner Pin's corners, in the order its controls and handles use. */
export const CORNERS = ['bl', 'br', 'tr', 'tl'] as const
export type Corner = (typeof CORNERS)[number]
export const CORNER_HOME: Record<Corner, Pt> = { bl: [0, 0], br: [1, 0], tr: [1, 1], tl: [0, 1] }

/**
 * The projective map taking the unit square onto a quad (Heckbert's square-to-quad), as a 3×3
 * row-major matrix: (u, v) at the square's bl, br, tr, tl lands on q[0..3].
 */
export function squareToQuad(q: readonly Pt[]): number[] {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q
  const sx = x0 - x1 + x2 - x3
  const sy = y0 - y1 + y2 - y3
  if (Math.abs(sx) < 1e-12 && Math.abs(sy) < 1e-12) {
    // A parallelogram: affine.
    return [x1 - x0, x3 - x0, x0, y1 - y0, y3 - y0, y0, 0, 0, 1]
  }
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2
  const den = dx1 * dy2 - dx2 * dy1
  const g = den === 0 ? 0 : (sx * dy2 - dx2 * sy) / den
  const h = den === 0 ? 0 : (dx1 * sy - sx * dy1) / den
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1]
}

/** The inverse of a 3×3 row-major matrix, or null when it is singular (corners in a line). */
export function invert3(m: readonly number[]): number[] | null {
  const [a, b, c, d, e, f, g, h, i] = m
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g
  const det = a * A + b * B + c * C
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null
  const k = 1 / det
  return [
    A * k, -(b * i - c * h) * k, (b * f - c * e) * k,
    B * k, (a * i - c * g) * k, -(a * f - c * d) * k,
    C * k, -(a * h - b * g) * k, (a * e - b * d) * k,
  ]
}

/** Apply a row-major 3×3 projective map to a point; null behind the projection (w ≤ 0). */
export function project(m: readonly number[], [x, y]: Pt): Pt | null {
  const w = m[6] * x + m[7] * y + m[8]
  if (w <= 1e-12) return null
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w]
}

/**
 * The index of the handle nearest p within `radius`, or -1. Distances are measured in pixels of an
 * output `aspect` wide by 1 high, so a handle is as easy to catch across as up and down.
 */
export function nearestHandle(points: readonly Pt[], p: Pt, radius: number, aspect = 1): number {
  let best = -1
  let bestD = radius
  points.forEach(([x, y], i) => {
    const d = Math.hypot((x - p[0]) * aspect, y - p[1])
    if (d <= bestD) {
      bestD = d
      best = i
    }
  })
  return best
}

/**
 * Edge blend for overlapping projectors (Bourke): across a blend zone t goes 0 → 1, and the light
 * goes from black to full along an S-curve whose steepness is `curve`, then through 1/`gamma` so two
 * projectors overlapping add up to even brightness on screen.
 */
export function blendRamp(t: number, curve: number, gamma: number): number {
  const x = Math.min(1, Math.max(0, t))
  const p = Math.max(1, curve)
  const f = x < 0.5 ? 0.5 * Math.pow(2 * x, p) : 1 - 0.5 * Math.pow(2 * (1 - x), p)
  return Math.pow(f, 1 / Math.max(0.1, gamma))
}

/* ---- Mesh Warp: a grid of points, each cell a bilinear patch ---- */

const cross = (a: Pt, b: Pt) => a[0] * b[1] - a[1] * b[0]

/**
 * Where p falls in the bilinear patch a (0,0), b (1,0), c (1,1), d (0,1), as (u, v); null when it is
 * outside. Quilez's inverse bilinear; the shader in Mesh Warp is the same, keep them in step.
 */
export function invBilinear(p: Pt, a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const e: Pt = [b[0] - a[0], b[1] - a[1]]
  const f: Pt = [d[0] - a[0], d[1] - a[1]]
  const g: Pt = [a[0] - b[0] + c[0] - d[0], a[1] - b[1] + c[1] - d[1]]
  const h: Pt = [p[0] - a[0], p[1] - a[1]]
  const k2 = cross(g, f)
  const k1 = cross(e, f) + cross(h, g)
  const k0 = cross(h, e)
  const uOf = (v: number) => {
    const dx = e[0] + g[0] * v
    const dy = e[1] + g[1] * v
    return Math.abs(dx) > Math.abs(dy) ? (h[0] - f[0] * v) / dx : (h[1] - f[1] * v) / dy
  }
  const inside = (u: number, v: number) => u >= -1e-9 && u <= 1 + 1e-9 && v >= -1e-9 && v <= 1 + 1e-9
  if (Math.abs(k2) < 1e-9) {
    if (Math.abs(k1) < 1e-12) return null
    const v = -k0 / k1
    const u = uOf(v)
    return inside(u, v) ? [u, v] : null
  }
  const disc = k1 * k1 - 4 * k0 * k2
  if (disc < 0) return null
  const w = Math.sqrt(disc)
  for (const v of [(-k1 - w) / (2 * k2), (-k1 + w) / (2 * k2)]) {
    const u = uOf(v)
    if (inside(u, v)) return [u, v]
  }
  return null
}

/** A grid of `cols` × `rows` points, row by row from the bottom, as [x0, y0, x1, y1, …]. */
export type Grid = number[]

export function homeGrid(cols: number, rows: number): Grid {
  const g: Grid = []
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) g.push(i / (cols - 1), j / (rows - 1))
  return g
}

const at = (g: Grid, cols: number, i: number, j: number): Pt => [g[(j * cols + i) * 2], g[(j * cols + i) * 2 + 1]]

/** Where the image's point s (0–1) lands on the output under a warp grid (forward, bilinear). */
export function warpForward(g: Grid, cols: number, rows: number, s: Pt): Pt {
  const fx = Math.min(cols - 1, Math.max(0, s[0] * (cols - 1)))
  const fy = Math.min(rows - 1, Math.max(0, s[1] * (rows - 1)))
  // The far edge belongs to the last cell (u or v = 1), not a cell past it.
  const i = Math.min(cols - 2, Math.floor(fx)), j = Math.min(rows - 2, Math.floor(fy))
  const u = fx - i, v = fy - j
  const a = at(g, cols, i, j), b = at(g, cols, i + 1, j), c = at(g, cols, i + 1, j + 1), d = at(g, cols, i, j + 1)
  return [
    (1 - u) * (1 - v) * a[0] + u * (1 - v) * b[0] + u * v * c[0] + (1 - u) * v * d[0],
    (1 - u) * (1 - v) * a[1] + u * (1 - v) * b[1] + u * v * c[1] + (1 - u) * v * d[1],
  ]
}

/** Which point of the image shows at output point p under a warp grid, or null for none (black). */
export function warpLookup(g: Grid, cols: number, rows: number, p: Pt): Pt | null {
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const uv = invBilinear(p, at(g, cols, i, j), at(g, cols, i + 1, j), at(g, cols, i + 1, j + 1), at(g, cols, i, j + 1))
      if (uv) return [(i + uv[0]) / (cols - 1), (j + uv[1]) / (rows - 1)]
    }
  }
  return null
}

/** The same warp on a finer or coarser grid, so changing the grid size keeps the shape. */
export function resampleGrid(g: Grid, cols: number, rows: number, toCols: number, toRows: number): Grid {
  const out: Grid = []
  for (let j = 0; j < toRows; j++) {
    for (let i = 0; i < toCols; i++) out.push(...warpForward(g, cols, rows, [i / (toCols - 1), j / (toRows - 1)]))
  }
  return out
}

/** The points of a grid as a list (for handles). */
export function gridPoints(g: Grid): Pt[] {
  const pts: Pt[] = []
  for (let k = 0; k + 1 < g.length; k += 2) pts.push([g[k], g[k + 1]])
  return pts
}
