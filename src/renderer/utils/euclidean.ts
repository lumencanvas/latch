/**
 * Bjorklund's algorithm: returns a length-`steps` array of 0/1 with `pulses` ones,
 * maximally even, starting on a pulse (canonical Euclidean rhythm).
 */
export function bjorklund(steps: number, pulses: number): number[] {
  steps = Math.max(0, Math.floor(steps))
  pulses = Math.max(0, Math.min(steps, Math.floor(pulses)))
  if (steps === 0) return []
  if (pulses === 0) return new Array(steps).fill(0)
  if (pulses === steps) return new Array(steps).fill(1)

  let a: number[][] = Array.from({ length: pulses }, () => [1])
  let b: number[][] = Array.from({ length: steps - pulses }, () => [0])

  while (b.length > 1) {
    const n = Math.min(a.length, b.length)
    const merged: number[][] = []
    for (let i = 0; i < n; i++) merged.push([...a[i], ...b[i]])
    const remA = a.slice(n)
    const remB = b.slice(n)
    a = merged
    b = remA.length ? remA : remB
  }

  return [...a.flat(), ...b.flat()]
}
