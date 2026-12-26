/**
 * A Web Serial port for the scripted network (tests/helpers/fakeNet.ts): opened at a baud rate,
 * read through one reader whose reads the story answers (bytes, the end of the stream, an error),
 * written to through writers that fail when the story says so.
 *
 * A port the chooser makes up (`serialPick: true`) is logged as the read-loop nodes use it. A port
 * the story lists (`serialPorts`, numbered from 1) is one the page may already use, with USB ids,
 * and its every call is logged with its number: what DMX Out does with a port (options, a break,
 * flushing and aborting its writer, closing it).
 *
 * As Web Serial has them, `readable` and `writable` are null until the port opens, again once it
 * closes, and `readable` after its stream fails for good.
 */
type Read = { value?: Uint8Array; done: boolean }

/** What a story says about a port it lists. */
export interface PortScript {
  /** `"0403:6001"`: its USB vendor and product ids (none: not a USB port). */
  usb?: string
  /** `false`: no `setSignals` (a browser that can't send a break). */
  signals?: boolean
  /** Open already: something else on the page holds it. */
  open?: boolean
}

export type SerialCall =
  | ['serialOpen', unknown]
  | ['serialWrite', number[]]
  | ['serialClose']
  | ['serialPortOpen', number, unknown]
  | ['serialPortWrite', number, number[]]
  | ['serialPortSignals', number, unknown]
  | ['serialPortFlush', number]
  | ['serialPortAbort', number]
  | ['serialPortClose', number]

/** The port's settings for its writes, which the story may change while it's open. */
export interface WriteScript {
  /** Writes fail with this message. */
  fail: string | null
  /** Writes never finish (a stuck interface) until the writer is aborted. */
  hang: boolean
}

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
  private opened = false
  private locked = false
  /** Writes not finished (hanging), each rejected when the writer is aborted. */
  private pending: Array<(e: Error) => void> = []
  writeError: string | null = null

  /**
   * `openError`: what an open throws at the time (null: it opens). `n`: the story's number for a
   * port it lists, else null. `writes`: what its writes do, read at each write.
   */
  constructor(
    private readonly log: (call: SerialCall) => void,
    private readonly openError: () => string | null,
    readonly n: number | null = null,
    private readonly script: PortScript = {},
    private readonly writes?: () => WriteScript,
  ) {
    this.opened = script.open === true
    if (script.signals !== false) {
      this.setSignals = async (signals: unknown) => {
        this.log(['serialPortSignals', this.number(), signals])
      }
    }
  }

  /** `port.setSignals(signals)`, unless the story's port has none. */
  setSignals?: (signals: unknown) => Promise<void>

  private number(): number {
    if (this.n === null) throw new Error("story: a chooser's port has no number (list the port in serialPorts)")
    return this.n
  }

  get readable() {
    return this.opened && !this.fatal ? this.stream : null
  }

  get writable() {
    return this.opened ? this.writableStream : null
  }

  /** Open now, as the story's `open` flags show it in `getPorts()`. */
  get isOpen(): boolean {
    return this.opened
  }

  /** `"0403:6001"`, or null. */
  get usb(): string | null {
    return this.script.usb ?? null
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

  private readonly writableStream = {
    getWriter: () => {
      if (this.n === null) {
        return {
          write: async (b: Uint8Array) => {
            this.log(['serialWrite', [...b]])
            if (this.writeError !== null) throw new Error(this.writeError)
          },
          releaseLock: () => {},
        }
      }
      if (this.locked) throw new TypeError("Failed to execute 'getWriter' on 'WritableStream': Cannot create writer when WritableStream is locked")
      this.locked = true
      return this.writer()
    },
  }

  /** A listed port's writer: what's written is queued, and closing waits until it has gone. */
  private writer() {
    const n = this.number()
    let closing: { resolve: () => void; reject: (e: Error) => void } | null = null
    const settleClose = () => {
      if (closing && !this.pending.length) {
        closing.resolve()
        closing = null
      }
    }
    return {
      write: (b: Uint8Array): Promise<void> => {
        this.log(['serialPortWrite', n, [...b]])
        const { fail, hang } = this.writes?.() ?? { fail: this.writeError, hang: false }
        if (fail !== null) return Promise.reject(new Error(fail))
        if (!hang) return Promise.resolve()
        return new Promise<void>((_, reject) => this.pending.push(reject))
      },
      close: (): Promise<void> => {
        this.log(['serialPortFlush', n])
        return new Promise<void>((resolve, reject) => {
          closing = { resolve, reject }
          settleClose()
        })
      },
      abort: async (): Promise<void> => {
        this.log(['serialPortAbort', n])
        const aborted = new DOMException('The writer was aborted.', 'AbortError')
        for (const reject of this.pending.splice(0)) reject(aborted)
        closing?.reject(aborted)
        closing = null
      },
      releaseLock: () => {
        this.locked = false
      },
    }
  }

  getInfo() {
    const usb = this.script.usb
    if (!usb) return {}
    const [v, p] = usb.split(':').map((h) => parseInt(h, 16))
    return { usbVendorId: v, usbProductId: p }
  }

  async open(o: { baudRate: number }): Promise<void> {
    if (this.n === null) this.log(['serialOpen', o.baudRate])
    else this.log(['serialPortOpen', this.n, o])
    if (this.opened && this.n !== null) {
      throw new DOMException("Failed to execute 'open' on 'SerialPort': The port is already open.", 'InvalidStateError')
    }
    const error = this.openError()
    if (error !== null) throw new Error(error)
    // Opened again after a close: new streams.
    this.opened = true
    this.ended = false
    this.fatal = false
    this.reads = []
    this.waiting = []
  }

  async close(): Promise<void> {
    if (this.n === null) {
      this.opened = false
      return
    }
    this.log(['serialPortClose', this.n])
    if (this.locked) throw new TypeError("Failed to execute 'close' on 'SerialPort': Cannot cancel a locked stream")
    this.opened = false
  }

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
