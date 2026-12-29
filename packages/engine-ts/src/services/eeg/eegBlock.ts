/**
 * EEG between nodes. A reader (Muse EEG today; OpenBCI or an LSL bridge later) puts out one
 * `EegBlock` per frame holding every sample that arrived since the last one, so a node like EEG
 * Classify sees the whole 256 Hz stream, not one sample per frame.
 */

export interface EegBlock {
  kind: 'eeg'
  /** Samples per second, per channel. */
  fs: number
  /** Channel names, in the order of `data`. */
  channels: string[]
  /** One array per channel, all the same length (may be 0). Microvolts. */
  data: Float32Array[]
}

export function isEegBlock(v: unknown): v is EegBlock {
  if (!v || typeof v !== 'object') return false
  const b = v as Partial<EegBlock>
  if (b.kind !== 'eeg' || typeof b.fs !== 'number' || !(b.fs > 0)) return false
  if (!Array.isArray(b.channels) || !Array.isArray(b.data) || b.data.length !== b.channels.length || b.data.length === 0) return false
  const n = b.data[0]?.length
  return b.data.every((d) => d instanceof Float32Array && d.length === n)
}

/**
 * Lines up channels that arrive as separate packets with a shared counter (Muse sends each
 * electrode on its own characteristic, 12 samples a packet, one counter per instant). A packet
 * instant goes out once every channel has it; one that is still missing a channel when the stream
 * has moved `maxLag` packets past it was lost on some channel and is dropped whole, so channels
 * never slide against each other. Counters wrap at 65536; one that jumps far away resyncs the
 * stream to it.
 */
export class EegAligner {
  private readonly pending = new Map<number, Array<number[] | undefined>>()
  private ready: number[][]
  private newest = -1

  constructor(
    private readonly channels: number,
    private readonly maxLag = 16,
    /** Most samples kept per channel between takes (older ones are dropped). */
    private readonly maxReady = 1024,
  ) {
    this.ready = Array.from({ length: channels }, () => [])
  }

  push(channel: number, counter: number, samples: readonly number[]): void {
    if (channel < 0 || channel >= this.channels || samples.length === 0) return
    // A counter far from the stream (it restarted, or one stray packet): follow it from here.
    // Without this, everything older than the stray `newest` waited ~25 minutes to catch up.
    if (this.newest >= 0 && Math.abs(wrapDiff(counter, this.newest)) > this.maxLag * 4) {
      this.pending.clear()
      this.newest = counter
    }
    let slot = this.pending.get(counter)
    if (!slot) {
      // Filled, not sparse: every() skips holes, which would call an instant complete too soon.
      slot = Array.from({ length: this.channels }, () => undefined)
      this.pending.set(counter, slot)
    }
    slot[channel] = samples.slice()
    if (this.newest < 0 || wrapDiff(counter, this.newest) > 0) this.newest = counter
    this.flush()
  }

  private flush(): void {
    // Instants in counter order, oldest first.
    const keys = [...this.pending.keys()].sort((a, b) => wrapDiff(a, b))
    for (const k of keys) {
      const slot = this.pending.get(k)!
      const complete = slot.every((s) => s !== undefined)
      if (complete) {
        const n = Math.min(...slot.map((s) => s!.length))
        for (let c = 0; c < this.channels; c++) for (let i = 0; i < n; i++) this.ready[c].push(slot[c]![i])
        this.pending.delete(k)
      } else if (wrapDiff(this.newest, k) > this.maxLag) {
        this.pending.delete(k) // lost on some channel
      } else {
        break // keep order: nothing newer goes out before this one is done or dropped
      }
    }
    const over = this.ready[0].length - this.maxReady
    if (over > 0) for (const r of this.ready) r.splice(0, over)
  }

  /** Every aligned sample since the last take. */
  take(): Float32Array[] {
    const out = this.ready.map((r) => Float32Array.from(r))
    for (const r of this.ready) r.length = 0
    return out
  }

  reset(): void {
    this.pending.clear()
    for (const r of this.ready) r.length = 0
    this.newest = -1
  }
}

/** a − b on a 16-bit wrapping counter, in −32768..32767. */
function wrapDiff(a: number, b: number): number {
  return ((((a - b) % 65536) + 98304) % 65536) - 32768
}
