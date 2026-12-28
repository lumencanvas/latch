// What the web build of eSpeak NG (the `phonemizer` package) asks of a page, for QuickJS: enough of
// Blob, DecompressionStream and TextDecoder to unpack its dictionaries and read what it wrote. It
// asks for nothing else, and there's nothing else here to ask: no files, no network.
;(() => {
  const { gunzip, utf8 } = globalThis.__latchHost
  delete globalThis.__latchHost
  const bytesOf = (part) =>
    part instanceof ArrayBuffer ? new Uint8Array(part) : new Uint8Array(part.buffer, part.byteOffset, part.byteLength)
  const join = (parts) => {
    const all = parts.map(bytesOf)
    const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0))
    let at = 0
    for (const p of all) {
      out.set(p, at)
      at += p.length
    }
    return out
  }

  globalThis.window = globalThis.self = globalThis
  globalThis.console = { log() {}, warn() {}, error() {} }
  globalThis.setTimeout = (f) => {
    Promise.resolve().then(f)
    return 0
  }
  globalThis.DecompressionStream = class {}
  globalThis.Blob = class {
    #bytes
    constructor(parts) {
      this.#bytes = join(parts)
    }
    stream() {
      const bytes = this.#bytes
      return {
        pipeThrough: () => ({
          async *[Symbol.asyncIterator]() {
            yield new Uint8Array(gunzip(bytes))
          },
        }),
      }
    }
    async arrayBuffer() {
      return this.#bytes.buffer
    }
  }
  globalThis.TextDecoder = class {
    decode(view) {
      return utf8(join([view]))
    }
  }
})()
