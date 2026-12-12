/**
 * A Web Serial port for the scripted network (tests/helpers/fakeNet.ts): opened at a baud rate,
 * read through one reader whose reads the story answers (bytes, the end of the stream, an error),
 * written to through writers that fail when the story says so.
 */
type Read = { value?: Uint8Array; done: boolean }

export class FakeSerialPort {
  private reads: Array<{ resolve: (r: Read) => void; reject: (e: Error) => void }> = []
  private waiting: Array<Read | Error> = []
  /** The stream ended (done, an error, or the reader cancelled): nothing more arrives. */
  ended = false
  /**
   * It ended in a fatal error (NetworkError: the device is gone), so `readable` is null, as Web
   * Serial makes it; after any other end, the next `getReader()` gets a new stream.
   */
  private fatal = false
  writeError: string | null = null

  /** `openError`: what an open throws at the time (null: it opens). */
  constructor(private readonly log: (call: ['serialOpen', unknown] | ['serialWrite', number[]] | ['serialClose']) => void, private readonly openError: () => string | null) {}

  get readable() {
    return this.fatal ? null : this.stream
  }

  private readonly stream = {
    getReader: () => {
      if (this.ended) {
        this.ended = false
        this.reads = []
        this.waiting = []
      }
      return this.reader()
    },
  }

  private reader() {
    return {
      read: (): Promise<Read> => {
        const next = this.waiting.shift()
        if (next instanceof Error) return Promise.reject(next)
        if (next) return Promise.resolve(next)
        return new Promise((resolve, reject) => this.reads.push({ resolve, reject }))
      },
      cancel: async () => {
        this.log(['serialClose'])
        this.finish({ done: true })
      },
      releaseLock: () => {},
    }
  }

  readonly writable = {
    getWriter: () => ({
      write: async (b: Uint8Array) => {
        this.log(['serialWrite', [...b]])
        if (this.writeError !== null) throw new Error(this.writeError)
      },
      releaseLock: () => {},
    }),
  }

  getInfo() {
    return {}
  }

  async open(o: { baudRate: number }): Promise<void> {
    this.log(['serialOpen', o.baudRate])
    const error = this.openError()
    if (error !== null) throw new Error(error)
    // Opened again after a close: new streams.
    this.ended = false
    this.fatal = false
    this.reads = []
    this.waiting = []
  }

  async close(): Promise<void> {}

  /** The board sent these bytes. */
  data(bytes: number[]): void {
    if (this.ended) throw new Error('story: the serial port has ended')
    this.answer({ value: new Uint8Array(bytes), done: false })
  }

  /** The stream ends: done (`name` null), or the read fails with an error of that name. */
  end(name: string | null, message = ''): void {
    if (this.ended) throw new Error('story: the serial port has ended')
    if (name === null) this.finish({ done: true })
    else {
      const e = new Error(message)
      e.name = name
      this.fatal = name === 'NetworkError'
      this.finish(e)
    }
  }

  private finish(r: Read | Error): void {
    if (this.ended) return
    this.ended = true
    this.answer(r)
  }

  private answer(r: Read | Error): void {
    const read = this.reads.shift()
    if (!read) this.waiting.push(r)
    else if (r instanceof Error) read.reject(r)
    else read.resolve(r)
  }
}
