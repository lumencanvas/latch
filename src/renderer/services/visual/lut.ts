/**
 * 3D colour lookup tables (LUTs) for LUT FX: the `.cube` format (Adobe/Resolve, the one colourists
 * share) and a few built-in looks made in code. A LUT of size N holds N³ colours, red fastest, then
 * green, then blue. For the shader it is laid out as one 2D texture N² wide and N high: the N blue
 * slices side by side, each a red × green square; the shader blends two slices (trilinear).
 */

export interface Lut {
  title: string
  size: number
  /** N³ × 3 floats, red fastest. */
  data: Float32Array
  domainMin: [number, number, number]
  domainMax: [number, number, number]
}

export const MAX_LUT_SIZE = 65

/** Reads a `.cube` file. Throws with a short reason when it isn't one LATCH can use. */
export function parseCube(text: string): Lut {
  let title = ''
  let size = 0
  let min: [number, number, number] = [0, 0, 0]
  let max: [number, number, number] = [1, 1, 1]
  const values: number[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const [key, ...rest] = line.split(/\s+/)
    const upper = key.toUpperCase()
    if (upper === 'TITLE') title = line.slice(5).trim().replace(/^"|"$/g, '')
    else if (upper === 'LUT_3D_SIZE') size = Number(rest[0])
    else if (upper === 'LUT_1D_SIZE') throw new Error('1D LUTs are not supported: export a 3D LUT (.cube)')
    else if (upper === 'DOMAIN_MIN') min = rest.slice(0, 3).map(Number) as [number, number, number]
    else if (upper === 'DOMAIN_MAX') max = rest.slice(0, 3).map(Number) as [number, number, number]
    else if (/^[-+.\d]/.test(key)) {
      const nums = line.split(/\s+/).slice(0, 3).map(Number)
      if (nums.length === 3 && nums.every(Number.isFinite)) values.push(...nums)
    }
  }
  if (!Number.isInteger(size) || size < 2) throw new Error('not a 3D .cube LUT (no LUT_3D_SIZE)')
  if (size > MAX_LUT_SIZE) throw new Error(`LUT_3D_SIZE ${size} is larger than ${MAX_LUT_SIZE}`)
  if (values.length !== size * size * size * 3) throw new Error(`expected ${size ** 3} colours, found ${values.length / 3}`)
  return { title, size, data: Float32Array.from(values), domainMin: min, domainMax: max }
}

type Look = (r: number, g: number, b: number) => [number, number, number]

const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const s = (x: number) => x * x * (3 - 2 * x) // smoothstep 0–1

/** Built-in looks, gentle enough to use as they are. */
export const LOOKS: Record<string, { label: string; fn: Look }> = {
  'teal-orange': {
    label: 'Teal and orange',
    fn: (r, g, b) => {
      const l = lum(r, g, b)
      const shadow = 1 - s(Math.min(1, l * 2)), light = s(Math.max(0, l * 2 - 1))
      return [mix(mix(r, 0.05, 0.25 * shadow), 1.0, 0.12 * light), mix(mix(g, 0.45, 0.2 * shadow), 0.62, 0.1 * light), mix(mix(b, 0.5, 0.3 * shadow), 0.32, 0.18 * light)]
    },
  },
  warm: { label: 'Warm', fn: (r, g, b) => [r * 1.06 + 0.02, g * 1.01, b * 0.88] },
  cool: { label: 'Cool', fn: (r, g, b) => [r * 0.9, g * 0.99 + 0.01, b * 1.08 + 0.03] },
  film: {
    label: 'Film (soft contrast, muted)',
    fn: (r, g, b) => {
      const l = lum(r, g, b)
      const c = (x: number) => 0.04 + 0.92 * s(x)
      return [c(mix(r, l, 0.2)), c(mix(g, l, 0.2)), c(mix(b, l, 0.2))]
    },
  },
  mono: { label: 'Black and white', fn: (r, g, b) => { const l = lum(r, g, b); return [l, l, l] } },
  sepia: {
    label: 'Sepia',
    fn: (r, g, b) => [0.393 * r + 0.769 * g + 0.189 * b, 0.349 * r + 0.686 * g + 0.168 * b, 0.272 * r + 0.534 * g + 0.131 * b],
  },
  identity: { label: 'None (identity)', fn: (r, g, b) => [r, g, b] },
}

export function builtinLut(name: string, size = 17): Lut {
  const look = LOOKS[name] ?? LOOKS.identity
  const data = new Float32Array(size ** 3 * 3)
  let i = 0
  for (let bi = 0; bi < size; bi++)
    for (let gi = 0; gi < size; gi++)
      for (let ri = 0; ri < size; ri++) {
        const [r, g, b] = look.fn(ri / (size - 1), gi / (size - 1), bi / (size - 1))
        data[i++] = r
        data[i++] = g
        data[i++] = b
      }
  return { title: look === LOOKS[name] ? look.label : 'None', size, data, domainMin: [0, 0, 0], domainMax: [1, 1, 1] }
}

/** The LUT as RGBA8 pixels, N² wide and N high: blue slice `b` occupies columns b·N … b·N + N − 1. */
export function lutPixels(lut: Lut): { width: number; height: number; pixels: Uint8Array } {
  const n = lut.size
  const width = n * n
  const pixels = new Uint8Array(width * n * 4)
  const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255)
  for (let b = 0; b < n; b++)
    for (let g = 0; g < n; g++)
      for (let r = 0; r < n; r++) {
        const src = ((b * n + g) * n + r) * 3
        const dst = (g * width + b * n + r) * 4
        pixels[dst] = byte(lut.data[src])
        pixels[dst + 1] = byte(lut.data[src + 1])
        pixels[dst + 2] = byte(lut.data[src + 2])
        pixels[dst + 3] = 255
      }
  return { width, height: n, pixels }
}

/**
 * What the shader does, on the CPU (tests): sample the laid-out pixels at a colour, bilinear within
 * a blue slice and linear between slices, as `texture2D` with linear filtering would.
 */
export function sampleLaidOut(px: { width: number; height: number; pixels: Uint8Array }, n: number, rgb: [number, number, number]): [number, number, number] {
  const at = (x: number, y: number, c: number) => px.pixels[(y * px.width + x) * 4 + c] / 255
  const bilinear = (fx: number, fy: number, c: number) => {
    const x0 = Math.floor(fx), y0 = Math.floor(fy)
    const x1 = Math.min(x0 + 1, px.width - 1), y1 = Math.min(y0 + 1, px.height - 1)
    const tx = fx - x0, ty = fy - y0
    return mix(mix(at(x0, y0, c), at(x1, y0, c), tx), mix(at(x0, y1, c), at(x1, y1, c), tx), ty)
  }
  const [r, g, b] = rgb.map((v) => Math.min(1, Math.max(0, v)) * (n - 1))
  const b0 = Math.floor(b), b1 = Math.min(b0 + 1, n - 1), f = b - b0
  const out: [number, number, number] = [0, 0, 0]
  for (let c = 0; c < 3; c++) out[c] = mix(bilinear(b0 * n + r, g, c), bilinear(b1 * n + r, g, c), f)
  return out
}
