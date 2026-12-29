/**
 * Blobs the recorders can write. A page reads a Blob's bytes only asynchronously (`arrayBuffer()`),
 * but the recorder writes a frame's outputs as the frame ends, so while installed every `Blob` and
 * `File` made (an FFmpeg result, a recording's take, a zip of frames) keeps the bytes it was made of,
 * and `blobBytes` hands them over. A Blob made otherwise (`slice()`, or one of the test DOM's own)
 * has none, and records as opaque.
 */

const made = new WeakMap<Blob, Uint8Array>()

/**
 * The bytes a plain Blob (not a File, which carries a name the native side has no place for) was
 * made of, if it was made while installed.
 */
export function blobBytes(b: Blob): Uint8Array | undefined {
  return b instanceof File ? undefined : made.get(b)
}

/** What a part adds: a string's UTF-8, a buffer's or a view's bytes, a recorded Blob's (or nothing known). */
function partBytes(part: BlobPart): Uint8Array | undefined {
  if (typeof part === 'string') return new TextEncoder().encode(part)
  if (part instanceof ArrayBuffer) return new Uint8Array(part.slice(0))
  if (ArrayBuffer.isView(part)) return new Uint8Array(part.buffer, part.byteOffset, part.byteLength).slice()
  return made.get(part)
}

/** The parts' bytes, or undefined when one is a Blob the recorder never saw made. */
function concat(parts: readonly BlobPart[] | undefined): Uint8Array | undefined {
  const maybe = (parts ?? []).map(partBytes)
  if (maybe.some((b) => b === undefined)) return undefined
  const each = maybe as Uint8Array[]
  const out = new Uint8Array(each.reduce((n, b) => n + b.length, 0))
  let at = 0
  for (const b of each) {
    out.set(b, at)
    at += b.length
  }
  return out
}

/** Make the page's `Blob` and `File` keep their bytes; returns what puts the originals back. */
export function installBlobBytes(): () => void {
  const OrigBlob = globalThis.Blob
  const OrigFile = globalThis.File
  class RecordedBlob extends OrigBlob {
    constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
      super(parts, options)
      const bytes = concat(parts)
      if (bytes) made.set(this, bytes)
    }
  }
  class RecordedFile extends OrigFile {
    constructor(parts: BlobPart[], name: string, options?: FilePropertyBag) {
      super(parts, name, options)
      const bytes = concat(parts)
      if (bytes) made.set(this, bytes)
    }
  }
  globalThis.Blob = RecordedBlob
  globalThis.File = RecordedFile
  return () => {
    globalThis.Blob = OrigBlob
    globalThis.File = OrigFile
  }
}
