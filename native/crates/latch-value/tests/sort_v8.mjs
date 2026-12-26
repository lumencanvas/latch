// Records how V8's Array.prototype.sort orders arrays under comparators good and bad, for
// tests/sort.rs: `node native/crates/latch-value/tests/sort_v8.mjs > native/crates/latch-value/tests/sort_v8.json`.
// The arrays come from a seeded generator the test ports (mulberry32), so the file holds only
// each case's recipe and a hash of the order V8 left it in (FNV-1a over the original indices).
// Change the cases on both sides together.

/** mulberry32: a generator with only 32-bit integer steps, easy to match exactly. */
function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const PATTERNS = {
  // Few values: many ties, so stability shows.
  ties: (rand, n) => Array.from({ length: n }, () => Math.floor(rand() * 8)),
  spread: (rand, n) => Array.from({ length: n }, () => Math.floor(rand() * 1000)),
  ascending: (rand, n) => Array.from({ length: n }, (_, i) => i * 2 + Math.floor(rand() * 2)),
  descending: (rand, n) => Array.from({ length: n }, (_, i) => (n - i) * 2 + Math.floor(rand() * 2)),
  // Long ascending and descending stretches: runs for the merges, and gallops.
  runs: (rand, n) => {
    const out = []
    while (out.length < n) {
      const len = 1 + Math.floor(rand() * 40)
      const start = Math.floor(rand() * 1000)
      const down = rand() < 0.5
      for (let i = 0; i < len && out.length < n; i++) out.push(down ? start - i : start + i)
    }
    return out
  },
}

/**
 * Natural runs of 1200, 800, 250, 200 and 300 (de Gouw et al.'s 120, 80, 25, 20, 30, scaled past
 * the minimum run), then 120 and 60: the sequence that breaks TimSort's run invariant one level
 * down unless the merge looks there too (the 2015 fix V8 has); the runs after it make the merges
 * differ. No run starts or ends on a multiple of 7, so a NaN comparison never joins two runs.
 */
export function invariantRuns() {
  const out = []
  let top = 10000
  for (const len of [1200, 800, 250, 200, 300, 120, 60]) {
    let base = top - 2000
    while (base % 7 === 0 || (base + len - 1) % 7 === 0) base++
    for (let j = 0; j < len; j++) out.push(base + j)
    top = base
  }
  return out
}

export const COMPARATORS = {
  ascending: (a, b) => a - b,
  descending: (a, b) => b - a,
  equal: () => 0,
  // NaN (taken as 0) whenever a multiple of 7 is involved: "equal" to everything, not transitive.
  nan7: (a, b) => (a % 7 === 0 || b % 7 === 0 ? NaN : a - b),
  // Answers that agree with no order at all.
  hash: (a, b) => ((a * 31 + b * 17) % 5) - 2,
  parity: (a, b) => (((a ^ b) & 1) === 1 ? -1 : 1),
  // Only the sign matters; large and fractional answers too.
  scaled: (a, b) => (a - b) * 0.001,
}

export const SIZES = [0, 1, 2, 3, 4, 7, 16, 31, 32, 33, 63, 64, 65, 100, 129, 200, 257, 600, 1500, 4000]

export function cases() {
  const out = []
  let seed = 1
  for (const pattern of Object.keys(PATTERNS)) {
    for (const comparator of Object.keys(COMPARATORS)) {
      for (const size of SIZES) {
        out.push({ pattern, comparator, size, seed: seed++ })
      }
    }
  }
  for (const comparator of Object.keys(COMPARATORS)) out.push({ pattern: 'invariant', comparator, size: 2930, seed: 0 })
  return out
}

function fnv1a(indices) {
  let h = 0x811c9dc5
  for (const i of indices) {
    for (const byte of [i & 0xff, (i >>> 8) & 0xff]) {
      h ^= byte
      h = Math.imul(h, 0x01000193) >>> 0
    }
  }
  return h
}

const rows = cases().map(({ pattern, comparator, size, seed }) => {
  const values = pattern === 'invariant' ? invariantRuns() : PATTERNS[pattern](mulberry32(seed), size)
  const cmp = COMPARATORS[comparator]
  const sorted = values.map((v, i) => ({ v, i })).sort((x, y) => cmp(x.v, y.v))
  return [pattern, comparator, size, seed, fnv1a(sorted.map((e) => e.i))]
})
process.stdout.write(`[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`)
