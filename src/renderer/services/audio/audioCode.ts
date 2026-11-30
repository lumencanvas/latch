/**
 * Audio Code's engine (node parity plan, 3.7): the user's `process(input, output, params)` runs
 * on every 128-sample block inside an AudioWorklet. One processor module is loaded per audio
 * context; each node's code goes to its processor over the port and is compiled there, so editing
 * the code never registers another processor.
 *
 * The code runs in the audio thread's worklet scope: no DOM, storage or network there, but it is
 * still the user's code, so the node is in CODE_NODE_TYPES and an imported flow asks first
 * (`_codeDisabled`). An exception stops the code until it changes; output is clamped to ±1 and
 * NaN becomes silence, so a mistake can't blast the speakers.
 */
import * as Tone from 'tone'

export const AUDIO_CODE_PARAMS = ['p1', 'p2', 'p3', 'p4'] as const

const PROCESSOR = 'latch-audio-code'
const WORKLET_SOURCE = `
class LatchAudioCode extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return ${JSON.stringify(AUDIO_CODE_PARAMS)}.map((name) => ({ name, defaultValue: 0, automationRate: 'k-rate' }))
  }
  constructor() {
    super()
    this.fn = null
    this.state = {}
    this.silent = [new Float32Array(128), new Float32Array(128)]
    this.dead = false
    // Returning true from process() keeps a processor alive even when disconnected: dispose
    // makes it return false so the audio thread lets it go.
    this.port.onmessage = (e) => { if (e.data.dispose) { this.dead = true; this.fn = null } else this.compile(e.data.code) }
  }
  compile(code) {
    this.fn = null
    this.state = {}
    if (!code) return
    try {
      const make = new Function('"use strict";\\n' + code + '\\n;return typeof process === "function" ? process : null')
      const fn = make()
      if (!fn) { this.port.postMessage({ error: 'Define a function process(input, output, params)' }); return }
      this.fn = fn
      this.port.postMessage({ error: null })
    } catch (err) {
      this.port.postMessage({ error: String(err && err.message || err) })
    }
  }
  process(inputs, outputs, parameters) {
    if (this.dead) return false
    const output = outputs[0]
    if (!this.fn) { for (const ch of output) ch.fill(0); return true }
    const raw = inputs[0] || []
    const input = [raw[0] || this.silent[0], raw[1] || raw[0] || this.silent[1]]
    const params = { p1: parameters.p1[0], p2: parameters.p2[0], p3: parameters.p3[0], p4: parameters.p4[0], sampleRate, time: currentTime, frame: currentFrame, state: this.state }
    try {
      // Called bare, so the code can't reach the processor (and its port) through \`this\`.
      const fn = this.fn
      fn(input, output, params)
    } catch (err) {
      this.fn = null
      this.port.postMessage({ error: String(err && err.message || err) })
      for (const ch of output) ch.fill(0)
      return true
    }
    for (const ch of output) {
      for (let i = 0; i < ch.length; i++) {
        const v = ch[i]
        ch[i] = v !== v ? 0 : v > 1 ? 1 : v < -1 ? -1 : v
      }
    }
    return true
  }
}
registerProcessor('${PROCESSOR}', LatchAudioCode)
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

export interface AudioCodeVoice {
  readonly output: Tone.Gain
  /** The last compile or run error, null when fine. */
  error(): string | null
  /** Compile new code (empty stops it). */
  setCode(code: string): void
  setInput(node: Tone.ToneAudioNode | null): void
  setParam(name: (typeof AUDIO_CODE_PARAMS)[number], value: number): void
  dispose(): void
}

/** Create a processor. Rejects when audio hasn't started. */
export async function createAudioCode(): Promise<AudioCodeVoice> {
  const ctx = Tone.getContext()
  await loadModule(ctx)
  const node = ctx.createAudioWorkletNode(PROCESSOR, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' })
  const output = new Tone.Gain(1)
  Tone.connect(node, output)
  let error: string | null = null
  node.port.onmessage = (e: MessageEvent<{ error: string | null }>) => {
    error = e.data.error
  }
  let input: Tone.ToneAudioNode | null = null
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
  const last: Record<string, number> = {}
  return {
    output,
    error: () => error,
    setCode: (code) => {
      error = null
      node.port.postMessage({ code })
    },
    setInput,
    setParam: (name, value) => {
      if (last[name] === value) return
      last[name] = value
      node.parameters.get(name)?.setValueAtTime(value, ctx.currentTime)
    },
    dispose() {
      setInput(null)
      node.port.postMessage({ dispose: true })
      node.port.onmessage = null
      node.disconnect()
      output.dispose()
    },
  }
}
