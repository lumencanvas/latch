/** qrCode, read back by a reader written from the other end: format, mask, order, correction, text. */
import { describe, it, expect } from 'vitest'
import { qrCode, QR_MAX_BYTES } from '@/utils/qrCode'

const MASK = [
  (r: number, c: number) => (r + c) % 2, (r: number) => r % 2, (_: number, c: number) => c % 3, (r: number, c: number) => (r + c) % 3,
  (r: number, c: number) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2, (r: number, c: number) => ((r * c) % 2) + ((r * c) % 3),
  (r: number, c: number) => (((r * c) % 2) + ((r * c) % 3)) % 2, (r: number, c: number) => (((r + c) % 2) + ((r * c) % 3)) % 2,
]
// Level M: [correction bytes in a block, then the data bytes of each block]
const LAYOUT: Record<number, [number, number[]]> = {
  1: [10, [16]], 2: [16, [28]], 3: [26, [44]], 4: [18, [32, 32]], 5: [24, [43, 43]], 6: [16, [27, 27, 27, 27]],
  7: [18, [31, 31, 31, 31]], 8: [22, [38, 38, 39, 39]], 9: [22, [36, 36, 36, 37, 37]],
}
const ALIGN: Record<number, number[]> = { 1: [], 2: [18], 3: [22], 4: [26], 5: [30], 6: [34], 7: [22, 38], 8: [24, 42], 9: [26, 46] }

const EXP: number[] = []
const LOG: number[] = []
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x
  LOG[x] = i
  x = x & 0x80 ? ((x << 1) ^ 0x11d) & 0xff : x << 1
}

function read(m: boolean[][]): string {
  const size = m.length
  const version = (size - 17) / 4
  let format = 0
  for (const [r, c] of [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]]) format = (format << 1) | (m[r][c] ? 1 : 0)
  format ^= 0b101010000010010
  expect(format >> 13, 'level M').toBe(0)
  const mask = MASK[(format >> 10) & 7]

  const centres = [6, ...ALIGN[version]]
  const isFixed = (r: number, c: number) =>
    r === 6 || c === 6 || (r < 9 && c < 9) || (r < 9 && c >= size - 8) || (r >= size - 8 && c < 9) ||
    (version >= 7 && ((r < 6 && c >= size - 11) || (c < 6 && r >= size - 11))) ||
    (version > 1 && centres.some((cr) => centres.some((cc) =>
      Math.abs(r - cr) <= 2 && Math.abs(c - cc) <= 2 && !(cr === 6 && (cc === 6 || cc === size - 7)) && !(cc === 6 && cr === size - 7))))
  const bits: number[] = []
  let up = true
  for (let c = size - 1; c > 0; c -= 2) {
    if (c === 6) c--
    for (let k = 0; k < size; k++) {
      const r = up ? size - 1 - k : k
      for (const cc of [c, c - 1]) if (!isFixed(r, cc)) bits.push((m[r][cc] ? 1 : 0) ^ (mask(r, cc) === 0 ? 1 : 0))
    }
    up = !up
  }
  const words = Array.from({ length: Math.floor(bits.length / 8) }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).join(''), 2))

  const [ecc, sizes] = LAYOUT[version]
  const blocks = sizes.map(() => [] as number[])
  let at = 0
  for (let i = 0; i < Math.max(...sizes); i++) sizes.forEach((n, b) => { if (i < n) blocks[b].push(words[at++]) })
  const data = blocks.flatMap((b) => [...b])
  for (let i = 0; i < ecc; i++) for (const b of blocks) b.push(words[at++])
  expect(at).toBe(words.length)
  // A block with nothing wrong is zero at every root.
  for (const b of blocks) {
    for (let root = 0; root < ecc; root++) {
      expect(b.reduce((sum, w) => (sum ? EXP[(LOG[sum] + root) % 255] : 0) ^ w, 0)).toBe(0)
    }
  }
  const stream = data.map((w) => w.toString(2).padStart(8, '0')).join('')
  expect(stream.slice(0, 4)).toBe('0100')
  const length = parseInt(stream.slice(4, 12), 2)
  return new TextDecoder().decode(Uint8Array.from({ length }, (_, i) => parseInt(stream.slice(12 + i * 8, 20 + i * 8), 2)))
}

describe('qrCode', () => {
  it('reads back at every size it makes, and what each just holds', () => {
    const sizes = new Set<number>()
    for (const n of [1, 14, 15, 26, 27, 42, 43, 62, 63, 84, 85, 106, 107, 122, 123, 152, 153, QR_MAX_BYTES]) {
      const text = Array.from({ length: n }, (_, i) => String.fromCharCode(33 + ((i * 37 + n) % 94))).join('')
      const code = qrCode(text)
      sizes.add(code.length)
      expect(read(code), `${n} bytes`).toBe(text)
    }
    expect([...sizes]).toEqual([21, 25, 29, 33, 37, 41, 45, 49, 53])
  })

  it('takes any text, and says when it is too long', () => {
    expect(read(qrCode('café 🎛'))).toBe('café 🎛')
    expect(() => qrCode('x'.repeat(QR_MAX_BYTES + 1))).toThrow(/181 bytes/)
  })
})
