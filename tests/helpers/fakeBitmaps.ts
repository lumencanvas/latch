/**
 * `createImageBitmap` for the recorders (tests/unit/vectors/), as three's ImageBitmapLoader calls
 * it for a glTF's textures (`createImageBitmap(blob, { premultiplyAlpha: 'none',
 * colorSpaceConversion: 'none' })`). happy-dom's decodes nothing.
 *
 * What a frame asked for settles before the next frame, as Chrome's decodes land between frames,
 * each logged then as an event (not a call): a picture Chrome decodes (a PNG or a JPEG, known by
 * its bytes, not its type) as `{ bitmapLoad: n, type, bytes, size: [w, h] }`, anything else as
 * `{ bitmapFail: n, type, bytes }`, rejecting with Chrome's `InvalidStateError` (n from 1; the
 * blob's type and its length). They're numbered in the order of their bytes, not the order asked
 * for: three asks as its promise chains reach each picture, an order nothing shows, and pictures
 * with the same bytes are the same picture. A native host asks for the same bytes and decodes them
 * itself.
 *
 * A bitmap is the handle `bitmap#<n>` (threeDescribe writes a texture's image so).
 */
import type { NetEvent } from './vectorFormat'

const HANDLE = Symbol.for('latch.handle')

/** A PNG's or a JPEG's size from its header, or `null` for bytes Chrome wouldn't decode. */
export function pictureSize(b: Uint8Array): [number, number] | null {
  const u32 = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (b.length >= 24 && png.every((x, i) => b[i] === x) && String.fromCharCode(...b.slice(12, 16)) === 'IHDR') {
    const [w, h] = [u32(16), u32(20)]
    return w > 0 && h > 0 ? [w, h] : null
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    // The first start of frame (SOF0–SOF15 but DHT, JPG and DAC) holds the size.
    let i = 2
    while (i + 9 < b.length && b[i] === 0xff) {
      const marker = b[i + 1]
      const len = (b[i + 2] << 8) | b[i + 3]
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        const [h, w] = [(b[i + 5] << 8) | b[i + 6], (b[i + 7] << 8) | b[i + 8]]
        return w > 0 && h > 0 ? [w, h] : null
      }
      i += 2 + len
    }
  }
  return null
}

interface Pending {
  type: string
  bytes: Uint8Array | null
  resolve: (bitmap: unknown) => void
  reject: (e: unknown) => void
}

export class FakeBitmaps {
  private n = 0
  private pending: Pending[] = []

  reset(): void {
    this.n = 0
    this.pending = []
  }

  /** Decodes asked for since the last frame. */
  get waiting(): boolean {
    return this.pending.length > 0
  }

  /** What `createImageBitmap` is while the fake is installed. */
  readonly create = (source: unknown): Promise<unknown> => {
    if (!(source instanceof Blob)) return Promise.reject(new TypeError('the fake createImageBitmap takes a Blob'))
    return new Promise((resolve, reject) => {
      const p: Pending = { type: source.type, bytes: null, resolve, reject }
      this.pending.push(p)
      void source.arrayBuffer().then((b) => (p.bytes = new Uint8Array(b)))
    })
  }

  /** The bitmaps asked for since the last frame, settled in the order of their bytes: the events. */
  settle(): NetEvent[] {
    const asked = this.pending.splice(0).map((p) => {
      if (!p.bytes) throw new Error("fake createImageBitmap: a blob's bytes weren't read by the next frame")
      return { ...p, bytes: p.bytes }
    })
    asked.sort((a, b) => compare(a.bytes, b.bytes) || (a.type < b.type ? -1 : a.type > b.type ? 1 : 0))
    const out: NetEvent[] = []
    for (const p of asked) {
      const n = ++this.n
      const size = pictureSize(p.bytes)
      if (size) {
        out.push({ bitmapLoad: n, type: p.type, bytes: p.bytes.length, size })
        p.resolve({ width: size[0], height: size[1], close() {}, [HANDLE]: `bitmap#${n}` })
      } else {
        out.push({ bitmapFail: n, type: p.type, bytes: p.bytes.length })
        p.reject(new DOMException('The source image could not be decoded.', 'InvalidStateError'))
      }
    }
    return out
  }
}

/** Bytes in order: the first that differ, else the shorter first. */
function compare(a: Uint8Array, b: Uint8Array): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i]
  return a.length - b.length
}
