/**
 * GPU Particles' built-in kernels (G1): each a WGSL body for the GPU and the same step in JS for a
 * machine without WebGPU (small counts only). A body sees p, v (vec3f), fi, t, dt, a–d and hash(x).
 */
export type Preset = 'swirl' | 'fountain' | 'orbit'

export const PRESET_WGSL: Record<Preset, string> = {
  swirl: `let f = vec3f(sin(p.y * 1.7 + t), sin(p.z * 1.3 + t * 0.7), sin(p.x * 1.1 - t)) * (0.2 + a * 2.0) - p * 0.2;
v = v * 0.98 + f * dt;
p = p + v * dt;`,
  fountain: `v.y = v.y - (1.0 + a * 8.0) * dt;
p = p + v * dt;
if (p.y < -1.0) {
  let h1 = hash(fi + t * 13.7);
  let h2 = hash(fi * 1.31 + t * 7.1);
  let h3 = hash(fi * 2.17 + t * 3.3);
  p = vec3f(0.0, -1.0, 0.0);
  v = vec3f((h1 - 0.5) * (0.5 + b * 2.0), 2.5 + h2 * 2.0, (h3 - 0.5) * (0.5 + b * 2.0));
}`,
  orbit: `let r = max(length(p), 0.15);
v = v - p / (r * r * r) * (0.2 + a * 2.0) * dt;
p = p + v * dt;`,
}

/** What Custom starts with: a gentle drift you can edit. */
export const CUSTOM_EXAMPLE = `// p, v: position and velocity (vec3f); fi: index; t, dt: time; a–d: inputs; hash(x): 0–1
let wave = sin(p.x * 2.0 + t) * a;
v = v * 0.95 + vec3f(0.0, wave, 0.0) * dt;
p = p + v * dt;`

/** A tiny seeded random (mulberry32) for starting positions. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let x = s
    x = Math.imul(x ^ (x >>> 15), x | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

/** Starting state, 8 floats a particle (x y z 1, vx vy vz 0). */
export function initialState(preset: Preset | 'custom', count: number, seed: number): Float32Array {
  const s = new Float32Array(count * 8)
  const r = rng(seed)
  for (let i = 0; i < count; i++) {
    const o = i * 8
    s[o + 3] = 1
    if (preset === 'fountain') {
      s[o + 1] = -1.001 - r() * 3 // below the spout: they come up spread over the first seconds
      s[o + 5] = -r() * 6
      continue
    }
    if (preset === 'orbit') {
      const rad = 0.5 + r() * 1.5
      const ang = r() * Math.PI * 2
      s[o] = Math.cos(ang) * rad
      s[o + 1] = (r() - 0.5) * 0.1
      s[o + 2] = Math.sin(ang) * rad
      const sp = Math.sqrt(1.2 / rad) // ≈ circular for the default strength
      s[o + 4] = -Math.sin(ang) * sp
      s[o + 6] = Math.cos(ang) * sp
      continue
    }
    // A ball of radius 2.
    let x: number, y: number, z: number
    do { x = r() * 2 - 1; y = r() * 2 - 1; z = r() * 2 - 1 } while (x * x + y * y + z * z > 1)
    s[o] = x * 2
    s[o + 1] = y * 2
    s[o + 2] = z * 2
  }
  return s
}

const fract = (x: number) => x - Math.floor(x)
const hash = (x: number, seed: number) => fract(Math.sin(x * 12.9898 + seed * 78.233) * 43758.5453)

export interface CpuParams { t: number; dt: number; seed: number; a: number; b: number }

/** One step of a preset on the CPU, in place; writes positions (xyz 1) to `out`. */
export function cpuStep(preset: Preset, s: Float32Array, out: Float32Array, q: CpuParams): void {
  const n = s.length / 8
  for (let i = 0; i < n; i++) {
    const o = i * 8
    let px = s[o], py = s[o + 1], pz = s[o + 2]
    let vx = s[o + 4], vy = s[o + 5], vz = s[o + 6]
    if (preset === 'swirl') {
      const k = 0.2 + q.a * 2
      vx = vx * 0.98 + (Math.sin(py * 1.7 + q.t) * k - px * 0.2) * q.dt
      vy = vy * 0.98 + (Math.sin(pz * 1.3 + q.t * 0.7) * k - py * 0.2) * q.dt
      vz = vz * 0.98 + (Math.sin(px * 1.1 - q.t) * k - pz * 0.2) * q.dt
    } else if (preset === 'fountain') {
      vy -= (1 + q.a * 8) * q.dt
    } else {
      const r = Math.max(Math.hypot(px, py, pz), 0.15)
      const g = ((0.2 + q.a * 2) * q.dt) / (r * r * r)
      vx -= px * g
      vy -= py * g
      vz -= pz * g
    }
    px += vx * q.dt
    py += vy * q.dt
    pz += vz * q.dt
    if (preset === 'fountain' && py < -1) {
      const spread = 0.5 + q.b * 2
      px = 0; py = -1; pz = 0
      vx = (hash(i + q.t * 13.7, q.seed) - 0.5) * spread
      vy = 2.5 + hash(i * 1.31 + q.t * 7.1, q.seed) * 2
      vz = (hash(i * 2.17 + q.t * 3.3, q.seed) - 0.5) * spread
    }
    s[o] = px; s[o + 1] = py; s[o + 2] = pz
    s[o + 4] = vx; s[o + 5] = vy; s[o + 6] = vz
    out[i * 4] = px; out[i * 4 + 1] = py; out[i * 4 + 2] = pz; out[i * 4 + 3] = 1
  }
}
