/**
 * A QR code for a short text, a link say: bytes, up to version 9 (180 of them), with the middle
 * error correction (M: it reads with 15% of it damaged or covered). ISO/IEC 18004.
 */

/** By version, from 1: error correction bytes in each block, and blocks. */
const CORRECTION = [10, 16, 26, 18, 24, 16, 18, 22, 22]
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5]
/** Bytes a version holds, both kinds. */
const TOTAL = [26, 44, 70, 100, 134, 172, 196, 242, 292]
const ALIGNMENT = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46]]

export const QR_MAX_BYTES = 180

const MASKS: Array<(x: number, y: number) => boolean> = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

/** Multiply in GF(256), modulo x⁸ + x⁴ + x³ + x² + 1. */
function times(a: number, b: number): number {
  let r = 0
  for (let i = 7; i >= 0; i--) r = (r << 1) ^ ((r >> 7) * 0x11d) ^ (((b >> i) & 1) * a)
  return r
}

/** Reed–Solomon: `count` bytes that correct `data`. */
function correction(data: number[], count: number): number[] {
  const divisor = new Array<number>(count).fill(0)
  divisor[count - 1] = 1
  for (let i = 0, root = 1; i < count; i++, root = times(root, 2)) {
    for (let j = 0; j < count; j++) divisor[j] = times(divisor[j], root) ^ (divisor[j + 1] ?? 0)
  }
  const rest = new Array<number>(count).fill(0)
  for (const b of data) {
    const factor = b ^ rest.shift()!
    rest.push(0)
    for (let i = 0; i < count; i++) rest[i] ^= times(divisor[i], factor)
  }
  return rest
}

/** `value` followed by its remainder modulo `polynomial` (`bits` long): the format and version codes. */
function withRemainder(value: number, polynomial: number, bits: number): number {
  let r = value
  for (let i = 0; i < bits; i++) r = (r << 1) ^ ((r >> (bits - 1)) * polynomial)
  return (value << bits) | r
}

/** The text's bytes with their header, padding and correction, in the order they're drawn. */
function codewords(bytes: Uint8Array, v: number): number[] {
  const blocks = BLOCKS[v]
  const room = TOTAL[v] - CORRECTION[v] * blocks
  // Mode 4 (bytes) and the length, then the bytes, all half a byte along; the last half is the end mark.
  const nibbles = [4, bytes.length >> 4, bytes.length & 15, ...[...bytes].flatMap((b) => [b >> 4, b & 15]), 0]
  const data: number[] = []
  for (let i = 0; i < nibbles.length; i += 2) data.push((nibbles[i] << 4) | nibbles[i + 1])
  for (let pad = 0xec; data.length < room; pad ^= 0xec ^ 0x11) data.push(pad)

  const short = Math.floor(room / blocks)
  const longFrom = blocks - (room % blocks)
  const parts: Array<{ data: number[]; correction: number[] }> = []
  for (let i = 0, at = 0; i < blocks; i++) {
    const part = data.slice(at, (at += short + (i >= longFrom ? 1 : 0)))
    parts.push({ data: part, correction: correction(part, CORRECTION[v]) })
  }
  const out: number[] = []
  for (let i = 0; i <= short; i++) for (const p of parts) if (i < p.data.length) out.push(p.data[i])
  for (let i = 0; i < CORRECTION[v]; i++) for (const p of parts) out.push(p.correction[i])
  return out
}

/** How hard a pattern is to read (lower is better): long runs, 2×2 blocks, false finders, imbalance. */
function penalty(m: boolean[][]): number {
  const size = m.length
  let sum = 0
  const line = (at: (i: number) => boolean) => {
    let run = 0
    let bits = 0
    for (let i = 0; i < size; i++) {
      run = i > 0 && at(i) === at(i - 1) ? run + 1 : 1
      if (run === 5) sum += 3
      else if (run > 5) sum++
      bits = ((bits << 1) | (at(i) ? 1 : 0)) & 0x7ff
      if (i >= 10 && (bits === 0x5d0 || bits === 0x05d)) sum += 40
    }
  }
  for (let i = 0; i < size; i++) {
    line((x) => m[i][x])
    line((y) => m[y][i])
  }
  for (let y = 1; y < size; y++) {
    for (let x = 1; x < size; x++) if (m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x] && m[y][x] === m[y - 1][x - 1]) sum += 3
  }
  const dark = m.flat().filter(Boolean).length / (size * size)
  return sum + Math.floor(Math.abs(dark * 100 - 50) / 5) * 10
}

/** The code's squares, row by row: true is dark. Leave four light squares around it. */
export function qrCode(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text)
  const v = TOTAL.findIndex((total, i) => total - CORRECTION[i] * BLOCKS[i] >= bytes.length + 2)
  if (v < 0) throw new Error(`Too long for a QR code: ${bytes.length} bytes, of ${QR_MAX_BYTES} at most`)
  const size = 21 + 4 * v
  const m = Array.from({ length: size }, () => new Array<boolean>(size).fill(false))
  /** Squares that aren't data. */
  const fixed = Array.from({ length: size }, () => new Array<boolean>(size).fill(false))
  const set = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return
    m[y][x] = dark
    fixed[y][x] = true
  }

  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0)
    set(i, 6, i % 2 === 0)
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy))
        set(cx + dx, cy + dy, ring !== 2 && ring !== 4)
      }
    }
  }
  for (const cy of ALIGNMENT[v]) {
    for (const cx of ALIGNMENT[v]) {
      if ((cx < 8 && cy < 8) || (cx < 8 && cy > size - 9) || (cx > size - 9 && cy < 8)) continue // finders
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
    }
  }
  if (v >= 6) {
    const code = withRemainder(v + 1, 0x1f25, 12)
    for (let i = 0; i < 18; i++) {
      const dark = ((code >> i) & 1) === 1
      const [a, b] = [size - 11 + (i % 3), Math.floor(i / 3)]
      set(a, b, dark)
      set(b, a, dark)
    }
  }
  const format = (mask: number) => {
    const code = withRemainder(mask, 0x537, 10) ^ 0x5412 // level M is 00
    const bit = (i: number) => ((code >> i) & 1) === 1
    for (let i = 0; i < 6; i++) set(8, i, bit(i))
    set(8, 7, bit(6))
    set(8, 8, bit(7))
    set(7, 8, bit(8))
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i))
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i))
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i))
    set(8, size - 8, true)
  }
  format(0) // its squares aren't data

  const words = codewords(bytes, v)
  let i = 0
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right = 5 // the timing column
    const upward = ((right + 1) & 2) === 0
    for (let step = 0; step < size; step++) {
      const y = upward ? size - 1 - step : step
      for (const x of [right, right - 1]) {
        if (fixed[y][x]) continue
        m[y][x] = i < words.length * 8 && ((words[i >> 3] >> (7 - (i & 7))) & 1) === 1
        i++
      }
    }
  }

  const flip = (mask: number) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[mask](x, y)) m[y][x] = !m[y][x]
  }
  const scores = MASKS.map((_, mask) => {
    format(mask)
    flip(mask)
    const score = penalty(m)
    flip(mask)
    return score
  })
  const best = scores.indexOf(Math.min(...scores))
  format(best)
  flip(best)
  return m
}
