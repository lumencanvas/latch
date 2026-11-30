/** Histogram binning (node parity plan, 1.4), pure for tests. */

export const MAX_BINS = 1024

/** Bins for the range: Count even slices, or one per whole number from Min to Max. */
export function binCount(mode: string, min: number, max: number, bins: number): number {
  if (mode === 'whole') return Math.min(MAX_BINS, Math.floor(Math.max(min, max)) - Math.ceil(Math.min(min, max)) + 1)
  return Math.max(1, Math.min(MAX_BINS, Math.round(bins)))
}

/** Which bin a value falls in; values past either end count in the end bins. -1 for non-numbers. */
export function binOf(value: number, mode: string, min: number, max: number, n: number): number {
  if (!Number.isFinite(value)) return -1
  const lo = Math.min(min, max)
  const hi = Math.max(min, max)
  let i: number
  if (mode === 'whole') i = Math.round(value) - Math.ceil(lo)
  else i = hi > lo ? Math.floor(((value - lo) / (hi - lo)) * n) : 0
  return Math.min(n - 1, Math.max(0, i))
}

/** The value a bin stands for: its whole number, or the middle of its slice. */
export function binValue(i: number, mode: string, min: number, max: number, n: number): number {
  const lo = Math.min(min, max)
  const hi = Math.max(min, max)
  if (mode === 'whole') return Math.ceil(lo) + i
  return lo + ((i + 0.5) * (hi - lo)) / n
}
