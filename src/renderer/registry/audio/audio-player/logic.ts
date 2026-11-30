/** Sampler playhead and loop arithmetic (node parity plan, 3.2), pure for tests. */

/** The loop region in seconds: `end` 0 (or past the clip) means the clip's end. */
export function regionOf(duration: number, start: number, end: number): { start: number; end: number } {
  const s = Math.min(Math.max(0, start), Math.max(0, duration - 0.001))
  const e = end > s && end <= duration ? end : duration
  return { start: s, end: e }
}

/**
 * Where playback is, 0–1 of the clip: `elapsed` seconds since starting at `offset`, at `rate`,
 * wrapping inside the loop region when looping, else stopping at the end.
 */
export function playheadFraction(elapsed: number, offset: number, rate: number, duration: number, loop: { start: number; end: number } | null): number {
  if (duration <= 0) return 0
  let t = offset + Math.max(0, elapsed) * rate
  if (loop && loop.end > loop.start && t >= loop.end) t = loop.start + ((t - loop.start) % (loop.end - loop.start))
  return Math.min(1, Math.max(0, t / duration))
}
