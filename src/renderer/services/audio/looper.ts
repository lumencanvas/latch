/**
 * The Looper's engine (node parity plan, 3.2): an AudioWorklet holding a stereo loop. The first
 * take sets the loop's length (snapped to whole bars when the node knows a bar's length); after
 * that it plays, overdubs (adds what comes in on top as it plays) or stops. Sample-accurate
 * because it all runs in the audio thread. Loaded from a blob, like bellows' worklets.
 */
import * as Tone from 'tone'

export type LooperMode = 'empty' | 'recording' | 'playing' | 'overdubbing' | 'stopped'

export interface LooperStatus {
  mode: LooperMode
  /** Loop length in seconds (0 while empty). */
  length: number
  /** Playhead, 0–1. */
  position: number
}

const PROCESSOR = 'latch-looper'
const WORKLET_SOURCE = `
class LatchLooper extends AudioWorkletProcessor {
  constructor(options) {
    super()
    const max = options.processorOptions.maxFrames
    this.max = max
    this.l = new Float32Array(max)
    this.r = new Float32Array(max)
    this.len = 0
    this.pos = 0
    this.mode = 'empty'
    this.tick = 0
    this.dead = false
    this.port.onmessage = (e) => this.command(e.data)
  }
  report() { this.port.postMessage({ mode: this.mode, len: this.len, pos: this.pos }) }
  close(barFrames) {
    let len = this.pos
    if (barFrames > 0) len = Math.min(this.max, Math.max(barFrames, Math.round(len / barFrames) * barFrames))
    this.len = Math.max(1, len)
    this.pos = 0
    this.mode = 'playing'
  }
  command(m) {
    // Returning true from process() keeps a processor alive even when disconnected: on dispose,
    // free the buffer and return false so the audio thread lets it go.
    if (m.cmd === 'dispose') { this.dead = true; this.l = null; this.r = null; return }
    if (m.cmd === 'record') { this.l.fill(0); this.r.fill(0); this.len = 0; this.pos = 0; this.mode = 'recording' }
    else if (m.cmd === 'close') { if (this.mode === 'recording') this.close(m.barFrames || 0) }
    else if (m.cmd === 'overdub') { if (this.len) this.mode = 'overdubbing' }
    else if (m.cmd === 'play') { if (this.len) { if (this.mode === 'stopped') this.pos = 0; this.mode = 'playing' } }
    else if (m.cmd === 'stop') { if (this.len) this.mode = 'stopped' }
    else if (m.cmd === 'clear') { this.l.fill(0); this.r.fill(0); this.len = 0; this.pos = 0; this.mode = 'empty' }
    this.report()
  }
  process(inputs, outputs) {
    if (this.dead) return false
    const input = inputs[0] || []
    const il = input[0], ir = input[1] || input[0]
    const ol = outputs[0][0], or = outputs[0][1] || outputs[0][0]
    const n = ol.length
    for (let i = 0; i < n; i++) {
      const a = il ? il[i] : 0, b = ir ? ir[i] : 0
      if (this.mode === 'recording') {
        this.l[this.pos] = a; this.r[this.pos] = b
        ol[i] = 0; or[i] = 0
        if (++this.pos >= this.max) { this.close(0); this.report() }
      } else if ((this.mode === 'playing' || this.mode === 'overdubbing') && this.len) {
        ol[i] = this.l[this.pos]; or[i] = this.r[this.pos]
        if (this.mode === 'overdubbing') { this.l[this.pos] += a; this.r[this.pos] += b }
        if (++this.pos >= this.len) this.pos = 0
      } else { ol[i] = 0; or[i] = 0 }
    }
    // A position report about ten times a second.
    if (++this.tick % 32 === 0) this.report()
    return true
  }
}
registerProcessor('${PROCESSOR}', LatchLooper)
`

let loaded: Promise<void> | null = null
let loadedFor: unknown = null

function loadModule(ctx: Tone.BaseContext): Promise<void> {
  if (loaded && loadedFor === ctx) return loaded
  const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'text/javascript' }))
  loadedFor = ctx
  loaded = ctx.addAudioWorkletModule(url).finally(() => URL.revokeObjectURL(url))
  loaded.catch(() => {
    loaded = null
  })
  return loaded
}

export interface Looper {
  /** The loop's sound, as a Tone node. */
  readonly output: Tone.Gain
  status(): LooperStatus
  /** Feed a sound in (null unplugs). */
  setInput(node: Tone.ToneAudioNode | null): void
  record(): void
  /** End the first take; `barSeconds` > 0 snaps its length to whole bars. */
  close(barSeconds: number): void
  overdub(): void
  play(): void
  stop(): void
  clear(): void
  dispose(): void
}

/** Create a looper holding up to `maxSeconds` of stereo audio. Rejects when audio hasn't started. */
export async function createLooper(maxSeconds: number): Promise<Looper> {
  const ctx = Tone.getContext()
  await loadModule(ctx)
  const rate = ctx.sampleRate
  const node = ctx.createAudioWorkletNode(PROCESSOR, {
    numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit',
    processorOptions: { maxFrames: Math.round(Math.max(1, maxSeconds) * rate) },
  })
  const output = new Tone.Gain(1)
  Tone.connect(node, output)
  let status: LooperStatus = { mode: 'empty', length: 0, position: 0 }
  node.port.onmessage = (e: MessageEvent<{ mode: LooperMode; len: number; pos: number }>) => {
    const { mode, len, pos } = e.data
    status = { mode, length: len / rate, position: len ? pos / len : 0 }
  }
  let input: Tone.ToneAudioNode | null = null
  const send = (cmd: string, extra: Record<string, unknown> = {}) => node.port.postMessage({ cmd, ...extra })
  const setInput = (next: Tone.ToneAudioNode | null) => {
    if (next === input) return
    if (input) {
      try {
        Tone.disconnect(input, node)
      } catch {
        /* already gone */
      }
    }
    input = next
    if (input) Tone.connect(input, node)
  }
  return {
    output,
    status: () => status,
    setInput,
    record: () => send('record'),
    close: (barSeconds) => send('close', { barFrames: barSeconds > 0 ? Math.round(barSeconds * rate) : 0 }),
    overdub: () => send('overdub'),
    play: () => send('play'),
    stop: () => send('stop'),
    clear: () => send('clear'),
    dispose() {
      setInput(null)
      send('dispose')
      node.port.onmessage = null
      node.disconnect()
      output.dispose()
    },
  }
}
