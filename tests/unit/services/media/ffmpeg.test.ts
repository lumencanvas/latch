import { describe, it, expect } from 'vitest'
import { looksRight, toBytes } from '@/services/media/ffmpeg'

describe('ffmpeg service', () => {
  it('copies byte inputs, so FFmpeg transferring them never empties the original', async () => {
    const original = new Uint8Array([1, 2, 3, 4])
    const copy = await toBytes(original.subarray(1, 3))
    expect(Array.from(copy)).toEqual([2, 3])
    expect(copy.buffer).not.toBe(original.buffer)
    const ab = new Uint8Array([9]).buffer
    expect((await toBytes(ab)).buffer).not.toBe(ab)
  })

  it('accepts only a complete WebAssembly download, and refuses an HTML page', () => {
    const wasm = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 0, 0])
    expect(looksRight(wasm, true, 10)).toBe(true)
    expect(looksRight(wasm, true, 20)).toBe(false) // cut off
    expect(looksRight(new TextEncoder().encode('<!doctype html><html>captive portal</html>'), true, 0)).toBe(false)
    expect(looksRight(new TextEncoder().encode('<html>' + 'x'.repeat(200)), false, 0)).toBe(false)
  })
})
