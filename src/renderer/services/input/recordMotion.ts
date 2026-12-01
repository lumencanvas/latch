/**
 * Record motion (node parity plan 8.3): a control's movement, recorded and looped. Pure: the
 * recorder takes timed values, `sampleMotion` says what the loop is at a moment, and the store
 * (stores/motions.ts) feeds both from the flow and the override layer (E12).
 *
 * A motion starts when the control first moves after Record (so a pause before you start isn't
 * part of the loop), with the value it moved to, and ends when you stop it; the loop is that long. Values between recorded
 * points are joined in straight lines, except for steppy controls (whole numbers, toggles), which
 * hold each value until the next.
 */
export interface Motion {
  id: string
  nodeId: string
  controlId: string
  /** [seconds from the loop's start, value], in time order; the first is at 0. */
  points: Array<[number, number]>
  /** Loop length, seconds. */
  length: number
  /** Hold values (steps) instead of joining them. */
  steps?: boolean
  /** Not playing (kept, so it can be resumed). */
  paused?: boolean
}

export const MIN_LOOP = 0.25
export const MAX_LOOP = 600
export const MAX_POINTS = 4000

/** The loop's value `t` seconds after it started (any t; it wraps). */
export function sampleMotion(m: Pick<Motion, 'points' | 'length' | 'steps'>, t: number): number {
  const pts = m.points
  if (pts.length === 0) return 0
  const len = Math.max(MIN_LOOP, m.length)
  const x = ((t % len) + len) % len
  // Last point at or before x (binary search: recordings can be long).
  let lo = 0
  let hi = pts.length - 1
  if (x < pts[0][0]) return pts[0][1]
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (pts[mid][0] <= x) lo = mid
    else hi = mid - 1
  }
  const [t0, v0] = pts[lo]
  const next = pts[lo + 1]
  if (!next || m.steps) return v0 // after the last point the value holds to the loop's end
  const [t1, v1] = next
  return t1 > t0 ? v0 + ((v1 - v0) * (x - t0)) / (t1 - t0) : v1
}

/**
 * Drop points a straight line through their neighbours already gives (within `tolerance`, in the
 * value's own units): a slow sweep recorded at 60 frames a second becomes a handful of points.
 */
export function thinPoints(pts: Array<[number, number]>, tolerance: number): Array<[number, number]> {
  if (pts.length <= 2 || tolerance <= 0) return pts.slice()
  const keep = new Uint8Array(pts.length)
  keep[0] = keep[pts.length - 1] = 1
  const stack: Array<[number, number]> = [[0, pts.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    let worst = -1
    let worstD = tolerance
    const [ta, va] = pts[a]
    const [tb, vb] = pts[b]
    for (let i = a + 1; i < b; i++) {
      const [t, v] = pts[i]
      const line = tb > ta ? va + ((vb - va) * (t - ta)) / (tb - ta) : va
      const d = Math.abs(v - line)
      if (d > worstD) {
        worstD = d
        worst = i
      }
    }
    if (worst >= 0) {
      keep[worst] = 1
      stack.push([a, worst], [worst, b])
    }
  }
  return pts.filter((_, i) => keep[i])
}

/** Records one control: feed it the value every frame; it starts on the first change. */
export class MotionRecorder {
  private start = -1
  private last: number
  private readonly pts: Array<[number, number]> = []

  constructor(
    readonly nodeId: string,
    readonly controlId: string,
    initial: number,
    readonly steps = false,
  ) {
    this.last = initial
  }

  /** Has the control moved yet? */
  get started(): boolean {
    return this.start >= 0
  }

  /** The value at time `now` (seconds, any clock). */
  feed(now: number, value: number): void {
    if (!Number.isFinite(value)) return
    if (this.start < 0) {
      if (value === this.last) return
      this.start = now // the loop begins with the first move
    }
    const t = now - this.start
    if (t > MAX_LOOP) return
    const prev = this.pts[this.pts.length - 1]
    if (prev && prev[1] === value) return
    if (prev && prev[0] === t) prev[1] = value
    else this.pts.push([t, value])
    this.last = value
  }

  /** The finished loop, or null when the control never moved. */
  finish(now: number, id: string, range = 1): Motion | null {
    if (this.start < 0) return null
    const length = Math.min(MAX_LOOP, Math.max(MIN_LOOP, now - this.start))
    // Steppy values hold, so every change matters; smooth ones keep what the eye can see.
    let points = this.steps ? this.pts.slice() : thinPoints(this.pts, Math.abs(range) * 0.002)
    if (points.length > MAX_POINTS) points = thinPoints(points, Math.abs(range) * 0.01).slice(0, MAX_POINTS)
    return { id, nodeId: this.nodeId, controlId: this.controlId, points, length, ...(this.steps ? { steps: true } : {}) }
  }
}

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/

/** Motions from a file or storage: anything malformed is dropped, sizes capped. */
export function sanitizeMotions(raw: unknown): Motion[] {
  if (!Array.isArray(raw)) return []
  const out: Motion[] = []
  for (const m of raw.slice(0, 200)) {
    if (!m || typeof m !== 'object') continue
    const o = m as Record<string, unknown>
    if (typeof o.id !== 'string' || !ID_RE.test(o.id)) continue
    if (typeof o.nodeId !== 'string' || !o.nodeId || o.nodeId.length > 200) continue
    if (typeof o.controlId !== 'string' || !/^[A-Za-z0-9_.-]{1,80}$/.test(o.controlId)) continue
    const length = typeof o.length === 'number' && Number.isFinite(o.length) ? Math.min(MAX_LOOP, Math.max(MIN_LOOP, o.length)) : NaN
    if (!Number.isFinite(length) || !Array.isArray(o.points)) continue
    const points: Array<[number, number]> = []
    for (const p of o.points.slice(0, MAX_POINTS)) {
      if (!Array.isArray(p) || p.length !== 2) continue
      const [t, v] = p
      if (typeof t !== 'number' || typeof v !== 'number' || !Number.isFinite(t) || !Number.isFinite(v)) continue
      if (t < 0 || t > length || (points.length && t < points[points.length - 1][0])) continue
      points.push([t, v])
    }
    if (!points.length) continue
    out.push({
      id: o.id, nodeId: o.nodeId, controlId: o.controlId, points, length,
      ...(o.steps === true ? { steps: true } : {}), ...(o.paused === true ? { paused: true } : {}),
    })
  }
  return out
}
