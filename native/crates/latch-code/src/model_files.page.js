// What three.js's OBJ, FBX and USD loaders take from a page, for model_files.entry.js to run them
// in QuickJS. Imported before three.js: the loaders make a TextDecoder as they're loaded.
//
// - `TextDecoder`: UTF-8, on the host (`__latchModelHost.utf8`).
// - `<img>`: a picture asked for is noted (`pictures`), and loads when `Picture.load` says so.
// - `blob:` URLs: a picture inside a file is noted (`blobs`), and its URL is `blob:<index>`.
// - `window`'s size: what an FBX camera with no size of its own takes for its aspect. A native host
//   has none; it's the size the vector recorder's page has.

/** The pictures asked for, in order, and the blobs URLs were made of. */
export const pictures = []
export const blobs = []

export class Picture {
  listeners = {}
  crossOrigin = null
  url = null
  addEventListener(type, f) {
    ;(this.listeners[type] ??= []).push(f)
  }
  removeEventListener(type, f) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((x) => x !== f)
  }
  get src() {
    return this.url ?? ''
  }
  set src(url) {
    this.url = url
    pictures.push(this)
  }
  /** Its `load` event. */
  load() {
    for (const f of this.listeners.load ?? []) f.call(this, { type: 'load', target: this })
  }
}

globalThis.window = { innerWidth: 1024, innerHeight: 768 }
globalThis.document = { createElementNS: () => new Picture() }

globalThis.TextDecoder = class TextDecoder {
  decode(data) {
    if (data === undefined) return ''
    const bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data)
    return globalThis.__latchModelHost.utf8(bytes)
  }
}

globalThis.Blob = class Blob {
  constructor(parts, options) {
    this.part = parts[0]
    this.type = options?.type ?? ''
  }
}
globalThis.URL = {
  createObjectURL(blob) {
    blobs.push(blob)
    return `blob:${blobs.length - 1}`
  },
  // (The host lets go of a picture's URL once it has loaded.)
  revokeObjectURL() {},
}
