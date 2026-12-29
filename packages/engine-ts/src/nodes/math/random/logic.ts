/** Random's kinds (node parity plan, 1.4), pure for tests. Every function takes its random numbers. */

/** Deterministic hash of a seed → [0, 1): Uniform with a wired seed. */
export function seededUnit(seed: number): number {
  const x = Math.sin(seed * 12.9898) * 43758.5453
  return x - Math.floor(x)
}

/** A small seeded generator (mulberry32) → [0, 1): repeatable sequences for the other kinds. */
export function seededStream(seed: number): () => number {
  let a = (Math.floor(seed * 1000) ^ 0x9e3779b9) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Whole numbers from min to max inclusive, as [lo, hi]. */
export function intRange(min: number, max: number): [number, number] {
  const lo = Math.ceil(Math.min(min, max))
  const hi = Math.floor(Math.max(min, max))
  return [lo, Math.max(lo, hi)]
}

/**
 * One step of a random walk (Max's `drunk`): move by up to `step` either way, bouncing off the
 * ends so the walk stays inside [lo, hi] without sticking to them.
 */
export function walkStep(value: number, step: number, lo: number, hi: number, u: number, integer: boolean): number {
  if (hi <= lo) return lo
  let delta = (u * 2 - 1) * Math.abs(step)
  if (integer) delta = Math.round(delta)
  let next = value + delta
  const span = hi - lo
  // Reflect off the ends (a step bigger than the range folds back in).
  let off = (next - lo) % (2 * span)
  if (off < 0) off += 2 * span
  next = lo + (off > span ? 2 * span - off : off)
  return integer ? Math.round(next) : next
}

/** The most values Shuffle deals; a bigger range would be a huge deck. */
export const SHUFFLE_MAX = 4096

/**
 * Deal the next index of a shuffled deck of `n` (Max's `urn`): no repeats until every index has
 * come up, then a fresh deck that never starts with the index just dealt. Mutates `deck`.
 */
export function dealShuffle(deck: number[], n: number, last: number, rnd: () => number): number {
  if (n <= 1) return 0
  if (deck.length === 0) {
    for (let i = 0; i < n; i++) deck.push(i)
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1))
      ;[deck[i], deck[j]] = [deck[j], deck[i]]
    }
    // Dealt from the end: keep the last-dealt index from coming straight back.
    if (deck[deck.length - 1] === last) [deck[0], deck[deck.length - 1]] = [deck[deck.length - 1], deck[0]]
  }
  return deck.pop()!
}

/** Read weights from an array or a "1, 2, 1" string; negatives and junk count as 0. */
export function parseWeights(v: unknown): number[] {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\s,;]+/).filter(Boolean) : []
  return raw.map((x) => {
    const n = typeof x === 'number' ? x : parseFloat(String(x))
    return Number.isFinite(n) && n > 0 ? n : 0
  })
}

/** Pick an index with probability proportional to its weight; -1 when every weight is 0. */
export function pickWeighted(weights: number[], u: number): number {
  const total = weights.reduce((a, b) => a + b, 0)
  if (total <= 0) return -1
  let target = u * total
  for (let i = 0; i < weights.length; i++) {
    target -= weights[i]
    if (target < 0 && weights[i] > 0) return i
  }
  // Rounding at the top end: the last index with any weight.
  for (let i = weights.length - 1; i >= 0; i--) if (weights[i] > 0) return i
  return -1
}
