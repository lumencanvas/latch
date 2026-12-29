const ascii = (s: string) => [...new TextEncoder().encode(s)]

/** A PNG of `w` × `h` RGBA pixels (rows top first), stored uncompressed (zlib's stored blocks). */
export function png(w: number, h: number, rgba: number[]): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (b: number[]) => {
    let c = 0xffffffff
    for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const be = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
  const chunk = (type: string, data: number[]) => {
    const body = [...ascii(type), ...data]
    return [...be(data.length), ...body, ...be(crc(body))]
  }
  const raw: number[] = []
  for (let y = 0; y < h; y++) raw.push(0, ...rgba.slice(y * w * 4, (y + 1) * w * 4))
  // zlib: one stored block, then the Adler-32 of the data.
  let a = 1
  let b = 0
  for (const x of raw) {
    a = (a + x) % 65521
    b = (b + a) % 65521
  }
  const zlib = [0x78, 0x01, 1, raw.length & 255, raw.length >>> 8, ~raw.length & 255, (~raw.length >>> 8) & 255, ...raw, ...be(((b << 16) | a) >>> 0)]
  const ihdr = [...be(w), ...be(h), 8, 6, 0, 0, 0]
  return Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('IHDR', ihdr), ...chunk('IDAT', zlib), ...chunk('IEND', [])])
}
