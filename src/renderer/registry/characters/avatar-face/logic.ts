/**
 * Face → Avatar's pure parts. A tracked face arrives as ARKit's 52 blendshape scores; most avatars
 * have VRM's presets instead. `@hackbuild/rig` says how each preset is made of ARKit shapes (happy is
 * mostly the two smiles, aa mostly the jaw…). Going back, the presets overlap (every vowel opens the
 * jaw a little, relaxed is a small smile), so each is not read on its own: the weights are solved
 * together, as the mix of presets closest to the face (bounded least squares, a few projected
 * gradient steps from last frame's answer).
 */

export interface MorphWeight {
  morph: string
  weight: number
}

/**
 * The presets a face drives. Not `blink` (blinkLeft and blinkRight cover it) nor `neutral`; nor
 * `relaxed`, which is nearly a smaller happy (a smile without squint read as relaxed, and on VRoid
 * models relaxed closes the eyes): a resting mood, which Alive gives.
 */
export const FACE_PRESETS = [
  'happy', 'angry', 'sad', 'surprised',
  'aa', 'ih', 'ou', 'ee', 'oh',
  'blinkLeft', 'blinkRight', 'lookUp', 'lookDown', 'lookLeft', 'lookRight',
] as const

/** Left and right swapped in ARKit names, for a mirrored avatar (eyeBlinkLeft ↔ eyeBlinkRight). */
export function mirrorShapes(scores: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [name, v] of Object.entries(scores)) {
    const m = /^(.*)(Left|Right)$/.exec(name)
    out[m ? `${m[1]}${m[2] === 'Left' ? 'Right' : 'Left'}` : name] = v
  }
  return out
}

export class FaceSolver {
  private readonly shapes: string[]
  /** Each preset's column over the shapes, and AᵀA, and its largest eigenvalue (step size). */
  private readonly cols: Float64Array[]
  private readonly ata: Float64Array
  private readonly lipschitz: number
  readonly weights: Float64Array

  constructor(
    readonly presets: readonly string[],
    table: Readonly<Record<string, readonly MorphWeight[]>>,
  ) {
    this.shapes = [...new Set(presets.flatMap((p) => (table[p] ?? []).map((m) => m.morph)))]
    const index = new Map(this.shapes.map((s, i) => [s, i]))
    this.cols = presets.map((p) => {
      const c = new Float64Array(this.shapes.length)
      for (const m of table[p] ?? []) c[index.get(m.morph)!] += m.weight
      return c
    })
    const n = presets.length
    this.ata = new Float64Array(n * n)
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) this.ata[i * n + j] = dot(this.cols[i], this.cols[j])
    // Largest eigenvalue of AᵀA by power iteration: 1/L is a step that always converges.
    let v = new Float64Array(n).fill(1)
    let lambda = 1
    for (let k = 0; k < 50; k++) {
      const w = this.mul(v)
      lambda = Math.sqrt(dot(w, w)) || 1
      v = w.map((x) => x / lambda)
    }
    this.lipschitz = lambda
    this.weights = new Float64Array(n)
  }

  private mul(v: Float64Array): Float64Array {
    const n = this.presets.length
    const out = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      let s = 0
      for (let j = 0; j < n; j++) s += this.ata[i * n + j] * v[j]
      out[i] = s
    }
    return out
  }

  /** The preset weights (0–1) whose mix is closest to these shape scores; continues from the last answer. */
  solve(scores: Readonly<Record<string, number>>, steps = 30): Float64Array {
    const s = new Float64Array(this.shapes.length)
    this.shapes.forEach((name, i) => { s[i] = Math.min(1, Math.max(0, scores[name] ?? 0)) })
    const atb = this.cols.map((c) => dot(c, s))
    const h = this.weights
    for (let k = 0; k < steps; k++) {
      const g = this.mul(h)
      for (let i = 0; i < h.length; i++) h[i] = Math.min(1, Math.max(0, h[i] - (g[i] - atb[i]) / this.lipschitz))
    }
    return h
  }
}

function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

/** Eases `cur` toward `goal`: `smoothing` 0 jumps, 0.9 is slow. Per frame at 60 fps, scaled by dt. */
export function ease(cur: number, goal: number, smoothing: number, dt: number): number {
  const keep = Math.pow(Math.min(0.99, Math.max(0, smoothing)), dt * 60)
  return goal + (cur - goal) * keep
}
