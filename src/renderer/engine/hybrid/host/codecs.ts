/** WebCodecs for the Rust nodes (CLASP's video): encoders and decoders by number, and what each made. */

type Made =
  | { frame: VideoFrame; width: number; height: number }
  | { key: boolean; timestamp: number; bytes: Uint8Array }
  | { failed: true }

interface Codec {
  codec: VideoEncoder | VideoDecoder
  made: Made[]
}

export class CodecsHost {
  private readonly codecs = new Map<number, Codec>()
  /** Decoded frames not drawn yet: a decoder has only so many to give, so each is closed once it is. */
  private readonly undrawn = new Set<VideoFrame>()
  /** Frames made for an encoder, until it has them. */
  private readonly fresh = new Map<number, VideoFrame>()
  /** Encoder configs asked about, by their JSON: the browser answers later. */
  private readonly supported = new Map<string, boolean | null>()
  private made = 0
  private frames = 0

  /** `arrived`: a codec made something, which needn't wait for the next frame to be sent on. */
  constructor(private readonly arrived: () => void) {}

  available(): boolean {
    return typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined'
  }

  create(encoder: boolean): number {
    const made: Made[] = []
    const give = (m: Made): void => {
      made.push(m)
      this.arrived()
    }
    const error = (e: DOMException): void => {
      console.error(`[CLASP Video] ${encoder ? 'Encoder' : 'Decoder'} error:`, e)
      give({ failed: true })
    }
    const codec = encoder
      ? new VideoEncoder({
          output: (chunk) => {
            const bytes = new Uint8Array(chunk.byteLength)
            chunk.copyTo(bytes)
            give({ key: chunk.type === 'key', timestamp: chunk.timestamp, bytes })
          },
          error,
        })
      : new VideoDecoder({
          output: (frame) => {
            this.undrawn.add(frame)
            give({ frame, width: frame.displayWidth, height: frame.displayHeight })
          },
          error,
        })
    this.codecs.set(++this.made, { codec, made })
    return this.made
  }

  configure(codec: number, config: VideoEncoderConfig & VideoDecoderConfig): void {
    const c = this.codecs.get(codec)?.codec
    if (c instanceof VideoEncoder) c.configure(config)
    else c?.configure(config)
  }

  decode(codec: number, type: EncodedVideoChunkType, timestamp: number, data: Uint8Array<ArrayBuffer>): void {
    const c = this.codecs.get(codec)?.codec
    if (c instanceof VideoDecoder) c.decode(new EncodedVideoChunk({ type, timestamp, data }))
  }

  frame(canvas: HTMLCanvasElement | OffscreenCanvas, timestamp: number): number {
    this.fresh.set(++this.frames, new VideoFrame(canvas, { timestamp }))
    return this.frames
  }

  encode(codec: number, frame: number, keyFrame: boolean): void {
    const c = this.codecs.get(codec)?.codec
    const f = this.fresh.get(frame)
    this.fresh.delete(frame)
    if (!f) return
    try {
      if (c instanceof VideoEncoder) c.encode(f, { keyFrame })
    } finally {
      f.close()
    }
  }

  reset(codec: number): void {
    this.codecs.get(codec)?.codec.reset()
  }

  close(codec: number): void {
    const c = this.codecs.get(codec)
    if (!c) return
    this.codecs.delete(codec)
    for (const m of c.made) if ('frame' in m) this.drawn(m.frame)
    c.codec.close()
  }

  state(codec: number): CodecState {
    return this.codecs.get(codec)?.codec.state ?? 'closed'
  }

  queue(codec: number): number {
    const c = this.codecs.get(codec)?.codec
    return c instanceof VideoEncoder ? c.encodeQueueSize : 0
  }

  take(codec: number): Made[] {
    return this.codecs.get(codec)?.made.splice(0) ?? []
  }

  /** Whether the browser can encode so; undefined until it has said. */
  encodes(config: VideoEncoderConfig): boolean | undefined {
    const key = JSON.stringify(config)
    const known = this.supported.get(key)
    if (known === undefined) {
      this.supported.set(key, null)
      void VideoEncoder.isConfigSupported(config).then(
        ({ supported }) => this.supported.set(key, supported === true),
        () => this.supported.set(key, false),
      )
    }
    return known ?? undefined
  }

  /** A decoded frame is on its canvas: it's drawn once. */
  drawn(frame: VideoFrame): void {
    if (this.undrawn.delete(frame)) frame.close()
  }

  /** Stop: frames no node drew. */
  stop(): void {
    for (const frame of [...this.undrawn]) this.drawn(frame)
  }
}
