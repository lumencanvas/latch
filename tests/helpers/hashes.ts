/**
 * The fakes' hashes and noise, in a module that imports nothing: the setup file loads the canvas
 * fake (through the vector recorder) before a test file's mocks are registered, so anything it
 * imports is the app's own module for that run. fakeGfx imports the pointer, which the stories
 * mock: reached from here, its renders would read the real one (a mouse of zeros).
 */

/** FNV-1a (32-bit) over the UTF-8 bytes, as 8 hex digits: a shader's source in the log. */
export function sourceHash(text: string): string {
  let h = 0x811c9dc5
  for (const b of new TextEncoder().encode(text)) {
    h ^= b
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/** `sourceHash` over bytes themselves: FNV-1a, as eight hex digits. */
export function bytesHash(bytes: Uint8Array): string {
  let h = 0x811c9dc5
  for (const b of bytes) {
    h ^= b
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/** A read's bytes unless a story scripts them: xorshift32 noise, seeded by `sourceHash(seed)`. */
export function readNoise(seed: string, length: number): Uint8Array {
  let x = parseInt(sourceHash(seed), 16) || 1
  const out = new Uint8Array(length)
  for (let i = 0; i < length; i++) {
    x = (x ^ (x << 13)) >>> 0
    x = (x ^ (x >>> 17)) >>> 0
    x = (x ^ (x << 5)) >>> 0
    out[i] = x & 0xff
  }
  return out
}
