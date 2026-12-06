/** Motion's pure parts: where a time falls between frames, and looping or holding the end. */

export interface FramePair {
  i0: number
  i1: number
  /** 0 at i0, 1 at i1. */
  a: number
}

/** The two frames around `t` (clamped to the motion) and how far between them. */
export function frameAt(times: ArrayLike<number>, t: number): FramePair {
  const n = times.length
  if (n <= 1 || t <= times[0]) return { i0: 0, i1: 0, a: 0 }
  if (t >= times[n - 1]) return { i0: n - 1, i1: n - 1, a: 0 }
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (times[mid] <= t) lo = mid
    else hi = mid
  }
  const span = times[hi] - times[lo]
  return { i0: lo, i1: hi, a: span > 0 ? (t - times[lo]) / span : 0 }
}

/**
 * Time after a step: a loop wraps (either direction); otherwise it stops at the end it ran into and
 * says so. `start` is the motion's first frame time.
 */
export function step(t: number, dt: number, start: number, duration: number, loop: boolean): { t: number; ended: boolean } {
  if (duration <= 0) return { t: start, ended: !loop }
  const next = t + dt
  if (loop) return { t: start + ((((next - start) % duration) + duration) % duration), ended: false }
  if (next >= start + duration) return { t: start + duration, ended: dt > 0 }
  if (next <= start) return { t: start, ended: dt < 0 }
  return { t: next, ended: false }
}

/** A motion by name (any case) or number from 0; anything else, or nothing, is the first. */
export function pickMotion<T extends { name: string }>(motions: readonly T[], which: unknown): T | null {
  if (!motions.length) return null
  if (typeof which === 'number' && Number.isFinite(which)) return motions[Math.min(motions.length - 1, Math.max(0, Math.round(which)))]
  const s = typeof which === 'string' ? which.trim() : ''
  if (!s) return motions[0]
  if (/^\d+$/.test(s)) return motions[Math.min(motions.length - 1, Number(s))]
  return motions.find((m) => m.name.toLowerCase() === s.toLowerCase()) ?? motions[0]
}

/** A motion by name (any case) or number from 0; null for nothing, or a name or number it doesn't have. */
export function findMotion<T extends { name: string }>(motions: readonly T[], which: unknown): T | null {
  if (typeof which === 'number' && Number.isInteger(which)) return motions[which] ?? null
  const s = typeof which === 'string' ? which.trim() : ''
  if (!s) return null
  if (/^\d+$/.test(s)) return motions[Number(s)] ?? null
  return motions.find((m) => m.name.toLowerCase() === s.toLowerCase()) ?? null
}
