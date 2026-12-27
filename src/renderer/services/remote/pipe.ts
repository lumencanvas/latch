/**
 * Gets changes across a relay that may drop some, in order and once each, without queueing up what no
 * longer matters.
 *
 * A change has a key: a newer one for the same key replaces an older one that hasn't arrived yet, so a
 * fader dragged over a bad connection sends where it is, not everywhere it's been. A change without a
 * key (a trigger pressed, then let go) always arrives. What isn't confirmed is sent again, from the
 * first that's missing.
 */
import type { Channel } from './keys'

type Bytes = Uint8Array<ArrayBuffer>
/** [number, key, value] */
type Change = [id: number, key: string | null, value: unknown]
interface Envelope {
  /** The last change taken from the other side. */
  a: number
  /** The change before `c`'s first that was still on its way: without it, these can't be taken. */
  p: number
  c: Change[]
}

/** Messages with changes go at least this far apart, so changes go together. */
const GATHER_MS = 33
/** Sent again when not confirmed by then: a relay's round trip is about 200 ms. */
const AGAIN_MS = 500
/** Heard nothing for this long, and changes wait: only `beat` goes, until the other side is back. */
const QUIET_MS = 6000
/** Room for a relay message's 64 KB, less its address, the seal and the envelope. */
const MAX_BYTES = 56_000

const encoder = new TextEncoder()

export interface PipeOptions {
  channel: Channel
  send: (bytes: Bytes) => void
  /** Changes from the other side, in order. */
  take: (value: unknown) => void
  /** Tests: shorter waits. */
  again?: number
}

export class Pipe {
  private waiting: Array<{ change: Change; size: number; sentAt: number }> = []
  private lastId = 0
  private confirmed = 0
  private taken = 0
  private owesReply = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private timerAt = 0
  private flushedAt = 0
  private busy: Promise<unknown> = Promise.resolve()
  private closed = false
  /** When the other side was last heard. */
  heardAt = Date.now()

  private readonly again: number

  constructor(private readonly o: PipeOptions) {
    this.again = o.again ?? AGAIN_MS
  }

  /** Send a change. With a key, it stands in for any earlier one of that key still on its way. */
  put(key: string | null, value: unknown): void {
    if (this.closed) return
    const change: Change = [++this.lastId, key, value]
    const size = encoder.encode(JSON.stringify(change)).length + 1
    if (size > MAX_BYTES) {
      console.warn('[Remote] too large to send:', key, size)
      return
    }
    if (key !== null) this.waiting = this.waiting.filter((w) => w.change[1] !== key)
    this.waiting.push({ change, size, sentAt: 0 })
    this.flushIn(key === null ? 0 : Math.max(0, this.flushedAt + GATHER_MS - Date.now()))
  }

  /** Say something even with nothing new, so the other side knows this one is there. */
  beat(): void {
    this.owesReply = true
    this.flushIn(0)
  }

  /** A sealed message from the relay. Anything that isn't the other side's is dropped. */
  receive(bytes: Bytes): Promise<void> {
    return this.inTurn(async () => {
      const plain = await this.o.channel.open(bytes)
      if (!plain || this.closed) return
      const e = JSON.parse(new TextDecoder().decode(plain)) as Envelope
      if (Date.now() - this.heardAt >= QUIET_MS) this.flushIn(0) // back: what waited goes now
      this.heardAt = Date.now()
      if (e.a > this.confirmed) {
        this.confirmed = e.a
        this.waiting = this.waiting.filter((w) => w.change[0] > e.a)
      }
      if (!e.c.length) return
      this.owesReply = true
      this.flushIn(GATHER_MS)
      if (e.p > this.taken) return // one before these is missing: the other side sends them all again
      for (const [id, , value] of e.c) {
        if (id <= this.taken) continue
        this.taken = id
        this.o.take(value)
      }
    })
  }

  /** Send what's due. In a hidden page the pipe's own timers run late: whoever has a better clock calls this. */
  tick(): void {
    if (this.timer && Date.now() >= this.timerAt) this.flush()
  }

  close(): void {
    this.closed = true
    if (this.timer) clearTimeout(this.timer)
  }

  /** Everything put so far has been handed to the relay. */
  flushed(): Promise<unknown> {
    if (!this.closed) this.flush()
    return this.busy
  }

  /** Sealing and opening are asynchronous; messages keep their order. */
  private inTurn(job: () => Promise<void>): Promise<void> {
    const run = this.busy.then(job)
    this.busy = run.catch((e) => console.error('[Remote]', e))
    return run
  }

  private flushIn(ms: number): void {
    const at = Date.now() + ms
    if (this.timer && this.timerAt <= at) return
    if (this.timer) clearTimeout(this.timer)
    this.timerAt = at
    this.timer = setTimeout(() => this.flush(), ms)
  }

  private flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const now = Date.now()
    // From the first change that's new or has waited too long; those before it are on their way.
    const quiet = now - this.heardAt >= QUIET_MS
    const from = quiet ? -1 : this.waiting.findIndex((w) => now - w.sentAt >= this.again)
    if (from < 0 && !this.owesReply) return quiet ? undefined : this.wake(now)
    const rest = from < 0 ? [] : this.waiting.slice(from)
    const group: Change[] = []
    let room = MAX_BYTES
    for (const w of rest) {
      if (w.size > room) break
      room -= w.size
      w.sentAt = now
      group.push(w.change)
    }
    // With none of its own, what's said is only that this side is here.
    const before = from > 0 ? this.waiting[from - 1].change[0] : this.confirmed
    this.owesReply = false
    this.flushedAt = now
    void this.inTurn(async () => {
      const e: Envelope = { a: this.taken, p: before, c: group }
      const bytes = await this.o.channel.seal(encoder.encode(JSON.stringify(e)))
      if (!this.closed) this.o.send(bytes)
    })
    if (group.length < rest.length) this.flushIn(GATHER_MS) // the rest, in the next one
    else if (!quiet) this.wake(now)
  }

  /** Look again when the oldest unconfirmed change is due to be sent again. */
  private wake(now: number): void {
    if (!this.waiting.length) return
    const oldest = Math.min(...this.waiting.map((w) => w.sentAt))
    this.flushIn(Math.max(0, oldest + this.again - now))
  }
}
