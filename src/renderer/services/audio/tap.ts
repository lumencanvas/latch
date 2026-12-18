/**
 * The audio tap (node parity plan, E11): gap-free blocks of a sound's samples, for analysers that
 * need every sample in order (bellows `OnsetDetector`, `LoudnessMeter`, `ChromaAnalyzer`). An
 * `AnalyserNode` only gives overlapping snapshots that skip audio between frames.
 *
 * A tiny AudioWorklet copies its input in 1024-frame blocks and transfers them over its port.
 * Messages arrive in order, so the blocks are contiguous; this works whether or not the page is
 * cross-origin isolated (the plan's SharedArrayBuffer ring would need isolation everywhere). The
 * queue holds a few seconds: if nobody drains it (the editor hidden, the engine paused) the
 * oldest blocks are dropped rather than growing without limit.
 */
import * as Tone from 'tone'
import { loadWorkletModule } from '@/services/audio/worklets'

/** Frames per block the worklet posts. */
export const TAP_BLOCK = 1024
/** Most seconds queued before the oldest blocks are dropped. */
export const TAP_MAX_SECONDS = 4

const PROCESSOR = 'latch-audio-tap'
const WORKLET_SOURCE = `
class LatchAudioTap extends AudioWorkletProcessor {
  constructor() { super(); this.size = ${TAP_BLOCK}; this.fill = 0; this.l = new Float32Array(this.size); this.r = new Float32Array(this.size); this.on = true
    this.port.onmessage = (e) => { if (e.data === 'stop') this.on = false } }
  process(inputs) {
    if (!this.on) return false
    const input = inputs[0] || []
    // Nothing connected: no samples to deliver (silence from a connected source still counts).
    if (!input[0]) return true
    const il = input[0], ir = input[1] || input[0]
    for (let i = 0; i < il.length; i++) {
      this.l[this.fill] = il[i]; this.r[this.fill] = ir[i]
      if (++this.fill === this.size) {
        this.port.postMessage([this.l, this.r], [this.l.buffer, this.r.buffer])
        this.l = new Float32Array(this.size); this.r = new Float32Array(this.size); this.fill = 0
      }
    }
    return true
  }
}
registerProcessor('${PROCESSOR}', LatchAudioTap)
`

/** Something that plays audio: a Tone node or a native one. */
function isAudioSource(v: unknown): v is Tone.ToneAudioNode {
  return typeof v === 'object' && v !== null && typeof (v as { connect?: unknown }).connect === 'function'
}

function loadModule(ctx: Tone.BaseContext): Promise<void> {
  return loadWorkletModule(ctx, PROCESSOR, WORKLET_SOURCE)
}

/** A queue of [left, right] blocks, capped to `maxBlocks` (oldest dropped). Pure, for tests. */
export class BlockQueue {
  private blocks: Array<[Float32Array, Float32Array]> = []
  /** Blocks dropped because the queue was full (a gap in the audio). */
  dropped = 0
  constructor(private readonly maxBlocks: number) {}
  push(l: Float32Array, r: Float32Array): void {
    this.blocks.push([l, r])
    while (this.blocks.length > this.maxBlocks) {
      this.blocks.shift()
      this.dropped++
    }
  }
  /** Hand every queued block to `fn` in order and empty the queue; returns the frames delivered. */
  drain(fn: (left: Float32Array, right: Float32Array) => void): number {
    const blocks = this.blocks
    this.blocks = []
    let frames = 0
    for (const [l, r] of blocks) {
      fn(l, r)
      frames += l.length
    }
    return frames
  }
  get size(): number {
    return this.blocks.length
  }
}

export interface AudioTap {
  readonly sampleRate: number
  /** Listen to a node's audio input as it stands: an audio node, or nothing (null unplugs). */
  setSource(value: unknown): void
  /** Every block that arrived since the last drain, in order; returns the frames delivered. */
  drain(fn: (left: Float32Array, right: Float32Array) => void): number
  /** Blocks lost because nobody drained them in time. */
  readonly dropped: number
  dispose(): void
}

/** Create a tap. Rejects when audio hasn't started. */
export async function createAudioTap(): Promise<AudioTap> {
  const ctx = Tone.getContext()
  await loadModule(ctx)
  const node = ctx.createAudioWorkletNode(PROCESSOR, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: 'explicit' })
  // A worklet runs only when the graph pulls it: through a silent gain to the speakers.
  const sink = new Tone.Gain(0).toDestination()
  Tone.connect(node, sink)
  const sampleRate = ctx.sampleRate
  const queue = new BlockQueue(Math.ceil((TAP_MAX_SECONDS * sampleRate) / TAP_BLOCK))
  node.port.onmessage = (e: MessageEvent<[Float32Array, Float32Array]>) => queue.push(e.data[0], e.data[1])

  let source: Tone.ToneAudioNode | null = null
  const setSource = (value: unknown) => {
    // Only an audio node: Tone.disconnect walks anything else's `.output` for ever, so a number or
    // string left on the input hung the tab when it changed, or on Stop.
    const next = isAudioSource(value) ? value : null
    if (next === source) return
    if (source) {
      try {
        Tone.disconnect(source, node)
      } catch {
        /* already gone */
      }
    }
    source = next
    if (source) Tone.connect(source, node)
  }
  return {
    sampleRate,
    setSource,
    drain: (fn) => queue.drain(fn),
    get dropped() {
      return queue.dropped
    },
    dispose() {
      setSource(null)
      node.port.postMessage('stop')
      node.port.onmessage = null
      node.disconnect()
      sink.dispose()
    },
  }
}

/** A node's tap and the analyser it feeds, built together (async) and freed together. */
export interface TapSlot<A> {
  tap: AudioTap | null
  analyzer: A | null
  starting: boolean
  error: string | null
  retryAt: number
  disposed: boolean
}

export function newTapSlot<A>(): TapSlot<A> {
  return { tap: null, analyzer: null, starting: false, error: null, retryAt: 0, disposed: false }
}

/**
 * Start (once) a tap and `make(sampleRate)` for a slot; null until both are ready. When audio
 * hasn't started yet it says so and tries again a couple of seconds later.
 */
export function ensureTapped<A>(slot: TapSlot<A>, make: (sampleRate: number) => Promise<A>): { tap: AudioTap; analyzer: A } | null {
  if (slot.tap && slot.analyzer) return { tap: slot.tap, analyzer: slot.analyzer }
  if (slot.starting || slot.disposed || performance.now() < slot.retryAt) return null
  slot.starting = true
  createAudioTap()
    .then(async (tap) => {
      try {
        const analyzer = await make(tap.sampleRate)
        if (slot.disposed) return tap.dispose()
        slot.tap = tap
        slot.analyzer = analyzer
        slot.error = null
      } catch (e) {
        tap.dispose()
        throw e
      }
    })
    .catch((e) => {
      slot.error = /AudioWorklet|addModule|context/i.test(String(e)) || Tone.getContext().state !== 'running' ? "audio hasn't started: play something first" : String((e as Error)?.message ?? e)
      slot.retryAt = performance.now() + 2000
    })
    .finally(() => {
      slot.starting = false
    })
  return null
}

export function disposeTapSlot<A>(slot: TapSlot<A>): void {
  slot.disposed = true
  slot.tap?.dispose()
  slot.tap = null
  slot.analyzer = null
}
