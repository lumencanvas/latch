/**
 * Lossless audio capture for Record Audio's WAV format (node parity plan, 2.1). A tiny
 * AudioWorklet copies the raw samples of a Tone node (the master bus by default) and posts them
 * in blocks; stopping joins them and encodes a WAV with bellows' `encodeWav`. MediaRecorder can't
 * do this: it only writes compressed audio. The worklet loads from a blob URL, the way bellows
 * loads its own (same-origin, so cross-origin isolation is fine).
 */
import * as Tone from 'tone'
import { audioManager } from '@/services/audio/AudioManager'

/** The longest WAV take kept in memory (stereo 48 kHz float is ~23 MB a minute). */
export const MAX_WAV_SECONDS = 30 * 60

const PROCESSOR = 'latch-pcm-tap'
const WORKLET_SOURCE = `
class LatchPcmTap extends AudioWorkletProcessor {
  constructor() { super(); this.size = 4096; this.fill = 0; this.buf = [new Float32Array(this.size), new Float32Array(this.size)]; this.on = true;
    this.port.onmessage = (e) => { if (e.data === 'stop') { this.flush(); this.on = false } } }
  flush() { if (this.fill) { this.port.postMessage(this.buf.map((b) => b.slice(0, this.fill))); this.fill = 0 } }
  process(inputs) {
    if (!this.on) return false
    const input = inputs[0] || []
    const frames = input[0] ? input[0].length : 128
    for (let i = 0; i < frames; i++) {
      // A silent or disconnected input still advances time, so the file keeps its length.
      this.buf[0][this.fill] = input[0] ? input[0][i] : 0
      this.buf[1][this.fill] = input[1] ? input[1][i] : input[0] ? input[0][i] : 0
      if (++this.fill === this.size) { this.port.postMessage(this.buf.map((b) => b.slice())); this.fill = 0 }
    }
    return true
  }
}
registerProcessor('${PROCESSOR}', LatchPcmTap)
`

let moduleLoaded: Promise<void> | null = null
let loadedFor: unknown = null

function loadModule(ctx: Tone.BaseContext): Promise<void> {
  // A new audio context (after a reload of the audio system) needs the module again.
  if (moduleLoaded && loadedFor === ctx) return moduleLoaded
  const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'text/javascript' }))
  loadedFor = ctx
  moduleLoaded = ctx.addAudioWorkletModule(url).finally(() => URL.revokeObjectURL(url))
  moduleLoaded.catch(() => {
    moduleLoaded = null
  })
  return moduleLoaded
}

export interface PcmCapture {
  readonly sampleRate: number
  /** Seconds captured so far. */
  readonly seconds: number
  /** Set when the take stopped itself (length cap). */
  readonly error: string | null
  /** Stop and encode a 16-bit WAV. */
  stop(): Promise<Blob>
  /** Stop and hand back the raw samples (left, right) instead, e.g. to load into a player. */
  stopRaw(): Promise<{ channels: [Float32Array, Float32Array]; sampleRate: number }>
}

/** Start capturing `node` (the master bus when omitted). Rejects when audio hasn't started. */
export async function startPcmCapture(node?: Tone.ToneAudioNode | null): Promise<PcmCapture> {
  const source = node ?? audioManager.getMasterOutput()
  const ctx = Tone.getContext()
  await loadModule(ctx)
  const tap = ctx.createAudioWorkletNode(PROCESSOR, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' })
  // The tap must be pulled by the graph to run: through a silent gain to the speakers.
  const sink = new Tone.Gain(0).toDestination()
  Tone.connect(source, tap)
  Tone.connect(tap, sink)

  const left: Float32Array[] = []
  const right: Float32Array[] = []
  let frames = 0
  let error: string | null = null
  const sampleRate = ctx.sampleRate
  const maxFrames = MAX_WAV_SECONDS * sampleRate
  let finishedRaw: Promise<{ channels: [Float32Array, Float32Array]; sampleRate: number }> | null = null
  const lastBlock = { resolve: null as null | (() => void) }

  tap.port.onmessage = (e: MessageEvent<Float32Array[]>) => {
    if (frames >= maxFrames) {
      error = `Stopped: WAV takes are limited to ${MAX_WAV_SECONDS / 60} minutes`
      return
    }
    left.push(e.data[0])
    right.push(e.data[1])
    frames += e.data[0].length
    lastBlock.resolve?.()
  }

  const teardown = () => {
    try {
      Tone.disconnect(source, tap)
    } catch {
      /* already gone */
    }
    tap.disconnect()
    sink.dispose()
  }

  const stopRaw = () => {
    if (finishedRaw) return finishedRaw
    finishedRaw = (async () => {
      // Ask the worklet for its partial block, then give it a moment to arrive.
      await new Promise<void>((resolve) => {
        lastBlock.resolve = resolve
        tap.port.postMessage('stop')
        setTimeout(resolve, 200)
      })
      teardown()
      const join = (parts: Float32Array[]) => {
        const out = new Float32Array(frames)
        let at = 0
        for (const p of parts) {
          out.set(p.subarray(0, Math.min(p.length, frames - at)), at)
          at += p.length
          if (at >= frames) break
        }
        return out
      }
      return { channels: [join(left), join(right)] as [Float32Array, Float32Array], sampleRate }
    })()
    return finishedRaw
  }

  return {
    sampleRate,
    get seconds() {
      return frames / sampleRate
    },
    get error() {
      return error
    },
    stopRaw,
    async stop() {
      const { channels } = await stopRaw()
      const { encodeWav } = await import('bellowsjs')
      return new Blob([encodeWav(channels, sampleRate, { bitDepth: 16 })], { type: 'audio/wav' })
    },
  }
}
