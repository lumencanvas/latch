/**
 * WebCodecs for the recorders (tests/unit/vectors/), which happy-dom doesn't have: `VideoEncoder`,
 * `VideoDecoder`, `VideoFrame` and `EncodedVideoChunk` for CLASP Video Send and Receive, on a toy
 * codec. An encoded chunk's bytes are its frame's size (width then height, two bytes each,
 * big-endian) and filler to the story's length (`{ encodedSize: n }`, 64 unless said), so what a
 * Send encodes decodes on a Receive at the size it was sent; fewer than four bytes don't decode.
 *
 * Codecs number from 1 in a story, frames too (`frame#<n>`, drawn by fakeCanvas as themselves).
 * Every call is logged as made (`codecNew`, `codecConfigure`, `codecDecode`, `codecEncode`,
 * `codecReset`, `codecClose`, `codecSupported`, `frameNew` with what was drawn on its canvas), and a
 * call the state doesn't allow throws as Chrome's does (`InvalidStateError`). What a codec makes
 * lands before the next frame, logged as it lands: a decoded frame (`codecFrame`: the decoder, the
 * frame, its size), an encoded chunk (`codecChunk`: the encoder, its type, timestamp and length) or
 * a decoder's error (`codecError`, after which it's closed, as Chrome's is). A reset or close drops
 * what hadn't landed. A story can say the encoder's config isn't supported
 * (`{ codecUnsupported: true }`), how many frames wait to encode (`{ encodeQueue: n }`) and that
 * what's encoded from then on fails (`{ encodeError: true }`: an encoder's error); all are
 * logged, as the replay answers them.
 */
import { drawnAsThemselves, takeOps } from './fakeCanvas'
import type { NetCall, NetEvent } from './vectorFormat'

const HANDLE = Symbol.for('latch.handle')

type CodecState = 'unconfigured' | 'configured' | 'closed'

function invalid(what: string, state: CodecState): DOMException {
  return new DOMException(`Cannot call '${what}' on a ${state} codec.`, 'InvalidStateError')
}

/** A config as logged: its fields, a description's bytes as numbers. */
function logged(config: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(config)) out[k] = v instanceof Uint8Array ? Array.from(v) : v
  return out
}

export class FakeCodecs {
  private n = 0
  private frames = 0
  /** What lands before the next frame, in the order it was made. */
  private due: Array<() => void> = []
  private supported = true
  private queue = 0
  private size = 64
  private failing = false

  constructor(
    private readonly log: (c: NetCall) => void,
    private readonly made: (e: NetEvent) => void,
  ) {}

  /** A story's event, if it's the codecs'. */
  script(e: NetEvent): boolean {
    if ('codecUnsupported' in e) this.supported = !e.codecUnsupported
    else if ('encodeQueue' in e) this.queue = e.encodeQueue
    else if ('encodedSize' in e) this.size = e.encodedSize
    else if ('encodeError' in e) this.failing = e.encodeError
    else return false
    this.made(e)
    return true
  }

  /** Before a frame: what the codecs made since the last one. */
  land(): boolean {
    const due = this.due.splice(0)
    for (const f of due) f()
    return due.length > 0
  }

  reset(): void {
    this.n = 0
    this.frames = 0
    this.due = []
    this.supported = true
    this.queue = 0
    this.size = 64
    this.failing = false
  }

  /** The globals, for the recorders. */
  install(): void {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the classes' own `this` is a codec or a frame
    const codecs = this
    class VideoFrame {
      readonly timestamp: number
      readonly displayWidth: number
      readonly displayHeight: number
      constructor(source: HTMLCanvasElement, init: { timestamp: number }) {
        const n = ++codecs.frames
        this.timestamp = Math.trunc(Number(init.timestamp))
        this.displayWidth = source.width
        this.displayHeight = source.height
        ;(this as unknown as Record<symbol, string>)[HANDLE] = `frame#${n}`
        drawnAsThemselves.add(this)
        codecs.log(['frameNew', n, { w: source.width, h: source.height, ops: takeOps(source) }, this.timestamp])
      }
      close(): void {}
    }
    class EncodedVideoChunk {
      readonly type: string
      readonly timestamp: number
      readonly data: Uint8Array
      constructor(init: { type: unknown; timestamp: unknown; data: Uint8Array }) {
        // As Chrome's: a whole number of microseconds ([EnforceRange] long long) and a type of
        // EncodedVideoChunkType, else a TypeError (a peer's chunk can carry anything).
        const fail = (why: string) => new TypeError(`Failed to construct 'EncodedVideoChunk': ${why}`)
        if (init.timestamp === undefined) throw fail("Failed to read the 'timestamp' property from 'EncodedVideoChunkInit': Required member is undefined.")
        const t = Math.trunc(Number(init.timestamp))
        if (!Number.isFinite(t) || Math.abs(t) > Number.MAX_SAFE_INTEGER) throw fail("Value is outside the 'long long' value range.")
        const type = String(init.type)
        if (type !== 'key' && type !== 'delta') throw fail(`The provided value '${type}' is not a valid enum value of type EncodedVideoChunkType.`)
        this.type = type
        this.timestamp = t + 0
        this.data = new Uint8Array(init.data)
      }
      get byteLength(): number {
        return this.data.byteLength
      }
      copyTo(dest: Uint8Array): void {
        dest.set(this.data)
      }
    }
    class VideoDecoder {
      state: CodecState = 'unconfigured'
      private readonly n = ++codecs.n
      /** Bumped by a reset or close: what was under way doesn't land. */
      private epoch = 0
      constructor(private readonly init: { output: (f: VideoFrame) => void; error: (e: DOMException) => void }) {
        codecs.log(['codecNew', this.n, 'decoder'])
      }
      configure(config: Record<string, unknown>): void {
        codecs.log(['codecConfigure', this.n, logged(config)])
        if (this.state === 'closed') throw invalid('configure', this.state)
        this.state = 'configured'
      }
      decode(chunk: EncodedVideoChunk): void {
        codecs.log(['codecDecode', this.n, chunk.type, chunk.timestamp, Array.from(chunk.data)])
        if (this.state !== 'configured') throw invalid('decode', this.state)
        const epoch = this.epoch
        const d = chunk.data
        codecs.due.push(() => {
          if (this.epoch !== epoch || this.state !== 'configured') return
          if (d.length < 4) {
            this.state = 'closed'
            codecs.made({ codecError: this.n })
            this.init.error(new DOMException('Decoding error.', 'EncodingError'))
            return
          }
          const w = (d[0] << 8) | d[1]
          const h = (d[2] << 8) | d[3]
          const frame = Object.create(VideoFrame.prototype) as VideoFrame
          const k = ++codecs.frames
          Object.assign(frame, { timestamp: chunk.timestamp, displayWidth: w, displayHeight: h })
          ;(frame as unknown as Record<symbol, string>)[HANDLE] = `frame#${k}`
          drawnAsThemselves.add(frame)
          codecs.made({ codecFrame: [this.n, k, w, h] })
          this.init.output(frame)
        })
      }
      reset(): void {
        codecs.log(['codecReset', this.n])
        if (this.state === 'closed') throw invalid('reset', this.state)
        this.epoch++
        this.state = 'unconfigured'
      }
      close(): void {
        codecs.log(['codecClose', this.n])
        if (this.state === 'closed') throw invalid('close', this.state)
        this.epoch++
        this.state = 'closed'
      }
    }
    class VideoEncoder {
      state: CodecState = 'unconfigured'
      private readonly n = ++codecs.n
      private epoch = 0
      private encoded = 0
      constructor(private readonly init: { output: (c: EncodedVideoChunk, m?: unknown) => void; error: (e: DOMException) => void }) {
        codecs.log(['codecNew', this.n, 'encoder'])
      }
      static isConfigSupported(config: Record<string, unknown>): Promise<{ supported: boolean }> {
        codecs.log(['codecSupported', logged(config)])
        return Promise.resolve({ supported: codecs.supported })
      }
      get encodeQueueSize(): number {
        return codecs.queue
      }
      configure(config: Record<string, unknown>): void {
        codecs.log(['codecConfigure', this.n, logged(config)])
        if (this.state === 'closed') throw invalid('configure', this.state)
        this.state = 'configured'
      }
      encode(frame: VideoFrame, options?: { keyFrame?: boolean }): void {
        const keyFrame = options?.keyFrame ?? false
        codecs.log(['codecEncode', this.n, frame, keyFrame])
        if (this.state !== 'configured') throw invalid('encode', this.state)
        // The first frame after configure is a key frame, as any encoder's is.
        const type = keyFrame || this.encoded === 0 ? 'key' : 'delta'
        this.encoded++
        const epoch = this.epoch
        const { displayWidth: w, displayHeight: h, timestamp } = frame
        const size = codecs.size
        const fails = codecs.failing
        codecs.due.push(() => {
          if (this.epoch !== epoch || this.state !== 'configured') return
          if (fails) {
            this.state = 'closed'
            codecs.made({ codecError: this.n })
            this.init.error(new DOMException('Encoding error.', 'EncodingError'))
            return
          }
          const data = new Uint8Array(size)
          data.set([(w >> 8) & 255, w & 255, (h >> 8) & 255, h & 255].slice(0, size))
          for (let i = 4; i < size; i++) data[i] = (i * 7 + this.n) & 255
          codecs.made({ codecChunk: [this.n, type, timestamp, size] })
          this.init.output(new EncodedVideoChunk({ type, timestamp, data }))
        })
      }
      close(): void {
        codecs.log(['codecClose', this.n])
        if (this.state === 'closed') throw invalid('close', this.state)
        this.epoch++
        this.state = 'closed'
      }
    }
    const g = globalThis as Record<string, unknown>
    g.VideoFrame = VideoFrame
    g.EncodedVideoChunk = EncodedVideoChunk
    g.VideoDecoder = VideoDecoder
    g.VideoEncoder = VideoEncoder
  }
}
