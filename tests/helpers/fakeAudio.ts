/**
 * Audio for the vector stories (N6, docs/agents/plans/N6_AUDIO_2026-12-17.md): the few pieces of
 * Tone and Web Audio LATCH's bellows nodes and Audio Output touch, each logged as a call of the
 * scripted network (tests/helpers/fakeNet.ts), and bellows' kernel as a worklet node whose port
 * logs every message the real bellowsjs main thread posts it. The native host makes the same calls
 * on its own graph and kernel; the replay checks them.
 *
 * Graph nodes are named in the order they are made in a case (`a1`, `a2`…), the master gain
 * `master` and the speakers `destination`; a node handed on a wire is the handle `audio#<name>`.
 * The context's clock (`currentTime`) is the frame's time: a browser's moves only between render
 * quanta, so it reads the same throughout one synchronous frame.
 *
 * Calls:
 * - `['audioNew', name, kind, arg]`: a node made (`Gain` with its gain, `Signal` with its value,
 *   the context's `gain` and `analyser`, bellows' `kernel` with its worklet options).
 * - `['audioConnect', from, to, output, input]`, `['audioDisconnect', from, to | null]`.
 * - `['audioSet', name, what, value]`: a param or property written (a Gain's `gain`, a Reverb's
 *   `decay`), the value as given.
 * - `['audioCall', name, method]`: a source's `start()` or `stop()`.
 * - `['audioPost', name, message]`: a message posted to a worklet node's port (an audio tap's
 *   `'stop'`, a Looper's commands).
 * - `['audioDispose', name]`.
 * - `['audioRead', name]`: an analysis node read (`getValue()`: an FFT's bins, a meter's level).
 * - `['micClose', name]`, `['micOpen', name, refusal]`: `audioManager`'s microphone (a `UserMedia`,
 *   made as `['audioNew', name, 'UserMedia', null]`) closed, and opened: refused with the error
 *   named, or not (null), as the story set (`{ micRefuse }`; granted unless it says).
 * - `['kernel', message]`: a message posted to bellows' kernel.
 *
 * What a reading reads (`FakeAudio.read`): silence when nothing but story sources named
 * `silence…` feed the node (−Infinity dB, or 0 for a waveform or a normal-range meter); otherwise
 * noise (`readNoise`), seeded by the node, what feeds it and how many times it has been read, in
 * dB, as amplitude (a waveform) or as gain (a meter with `normalRange`). An envelope's level is
 * noise whatever feeds it (0–1). A waveform (an analyser's time-domain data too) fed only by
 * `saw:` sources reads them instead: the latest samples by the context's clock. The native
 * replay's host reads the same.
 *
 * A worklet node of LATCH's own is made as `['audioNew', name, 'worklet', { processor,
 * ...processorOptions }]`. An audio tap's (services/audio/tap.ts) is posted, as the clock moves on,
 * each 1024-sample block captured while something fed it (block `b` is samples 1024·b to
 * 1024·b + 1023 from the context's start): what its sources play summed, a `saw:` source its
 * sawtooths, a `silence…` one nothing, any other noise seeded by the source and the block. Left and
 * right are the same. A Looper's (services/audio/looper.ts) runs its processor by render quantum
 * (128 frames) as the clock moves on, the commands posted since taken first, and hands its port
 * each report as it makes one (every command's but `dispose`, and every 32nd quantum's), each
 * recorded as a `workletPost` event before the frame: the replay's host hands them back rather
 * than run a Looper itself. It runs whether or not anything pulls it, and only where it is is
 * modelled, not what it plays. An Audio Code's (services/audio/audioCode.ts) compiles the code
 * posted to it and runs it every quantum as its processor does, on silence, posting back (as
 * `workletPost` events) what it compiled to and what it threw: V8's messages, as Chrome's audio
 * thread gives them. What it plays isn't modelled.
 *
 * The Tone nodes keep what they're given as given: Tone's own conversions (`toSeconds` on a
 * Reverb's decay, range checks) are the host's, not modelled here.
 */
import { resolveObjectURL } from 'node:buffer'
import type { NetCall, NetEvent } from './vectorFormat'
import { readNoise } from './fakeGfx'
import { decodeWav, fnv } from './fakeDecode'

const HANDLE = Symbol.for('latch.handle')

/** The context's sample rate, Hz. */
const SAMPLE_RATE = 48000
/** An audio tap's block, in samples (services/audio/tap.ts's `TAP_BLOCK`). */
const TAP_BLOCK = 1024
/** A render quantum, in frames. */
const QUANTUM = 128

/**
 * Sample `i` (from the context's start) of a `saw:<f>` source (`saw:220`, or a chord
 * `saw:220+277+330`): sawtooths at those frequencies, 0.5 high in all.
 */
function saw(source: string, i: number): number {
  const freqs = source.slice(4).split('+').map(Number)
  let v = 0
  for (const f of freqs) v += (((i * f) % SAMPLE_RATE) / SAMPLE_RATE * 2 - 1) * (0.5 / freqs.length)
  return v
}

type Log = (call: NetCall) => void

/** The context's class, as `rawContext instanceof BaseAudioContext` checks it. */
class FakeBaseAudioContext {}

/** What every fake node shares: a name, connections logged. */
class Node {
  constructor(
    readonly fake: FakeAudio,
    readonly name: string,
  ) {
    Object.defineProperty(this, HANDLE, { value: `audio#${name}` })
  }
}

/** A native AudioNode (bellows' kernel, analyser and direct port gains). */
class FakeAudioNode extends Node {
  connect(to: unknown, output = 0, input = 0): unknown {
    this.fake.log(['audioConnect', this.name, nameOf(to), output, input])
    return to
  }
  disconnect(to?: unknown): void {
    this.fake.log(['audioDisconnect', this.name, to === undefined ? null : nameOf(to)])
  }
}

class FakeParam {
  private v: unknown
  constructor(
    private owner: Node,
    private what: string,
    value: unknown,
  ) {
    this.v = value
  }
  /** As a connection's end (a signal into a param): `<node>.<param>`. */
  get name(): string {
    return `${this.owner.name}.${this.what}`
  }
  get value(): unknown {
    return this.v
  }
  set value(v: unknown) {
    this.v = v
    this.owner.fake.log(['audioSet', this.owner.name, this.what, v])
  }
}

/** A Tone node: `connect` returns it, `dispose` marks it. */
class ToneNode extends Node {
  disposed = false
  connect(to: unknown): this {
    this.fake.log(['audioConnect', this.name, nameOf(to), 0, 0])
    return this
  }
  disconnect(to?: unknown): this {
    this.fake.log(['audioDisconnect', this.name, to === undefined ? null : nameOf(to)])
    return this
  }
  toDestination(): this {
    return this.connect(this.fake.destination)
  }
  dispose(): this {
    this.disposed = true
    this.fake.log(['audioDispose', this.name])
    return this
  }
}

function nameOf(n: unknown): string {
  if (n instanceof Node || n instanceof FakeParam) return n.name
  throw new Error(`fakeAudio: connected to something that isn't a fake audio node: ${String(n)}`)
}

/** Tone's nodes on `fake`: each logged as it's made (with what it was given), named in turn. */
function toneClasses(fake: FakeAudio): Record<string, unknown> {
  class Gain extends ToneNode {
    readonly gain: FakeParam
    constructor(value = 1) {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'Gain', value])
      this.gain = new FakeParam(this, 'gain', value)
    }
  }
  class Signal extends ToneNode {
    constructor(value = 0) {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'Signal', value])
    }
  }
  /** An FFT of `size` bins in dB; its smoothing a property, logged as written. */
  class FFT extends ToneNode {
    private s = 0.8
    readonly context = { sampleRate: fake.sampleRate }
    constructor(readonly size = 1024) {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'FFT', size])
    }
    get smoothing(): number {
      return this.s
    }
    set smoothing(v: number) {
      this.s = v
      fake.log(['audioSet', this.name, 'smoothing', v])
    }
    getValue(): Float32Array {
      return Float32Array.from(fake.read(this.name, this.size))
    }
  }
  /** A one-channel meter: its level in dB, or 0–1 with `normalRange`. */
  class Meter extends ToneNode {
    private gain: boolean
    constructor(options?: { normalRange?: boolean }) {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'Meter', options ?? null])
      this.gain = Boolean(options?.normalRange)
    }
    getValue(): number {
      return fake.read(this.name, 1, this.gain ? 'gain' : 'db')[0]
    }
  }
  /** An envelope follower; its smoothing a property, logged as written. */
  class Follower extends ToneNode {
    private s: unknown
    constructor(smoothing: unknown = 0.05) {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'Follower', smoothing])
      this.s = smoothing
    }
    get smoothing(): unknown {
      return this.s
    }
    set smoothing(v: unknown) {
      this.s = v
      fake.log(['audioSet', this.name, 'smoothing', v])
    }
  }
  /** Tone's curve from a mapping, as `setMap` fills it: `mapping((i / (len - 1)) * 2 - 1, i)`. */
  const shaperCurve = (mapping: (x: number, i: number) => number, length = 1024): Float32Array => {
    const array = new Float32Array(length)
    for (let i = 0, len = length; i < len; i++) array[i] = mapping((i / (len - 1)) * 2 - 1, i)
    return array
  }
  /** A waveshaper made from a mapping (its curve logged as made), `setMap` logged as the curve set. */
  class WaveShaper extends ToneNode {
    constructor(mapping: (x: number, i: number) => number, length = 1024) {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'WaveShaper', shaperCurve(mapping, length)])
    }
    setMap(mapping: (x: number, i: number) => number, length = 1024): this {
      fake.log(['audioSet', this.name, 'curve', shaperCurve(mapping, length)])
      return this
    }
  }
  /** A node with params (`setParam` writes them) and properties (logged when set), from defaults. */
  const withParams = (node: ToneNode, params: Record<string, unknown>, props: Record<string, unknown> = {}): void => {
    for (const [k, v] of Object.entries(params)) Object.defineProperty(node, k, { value: new FakeParam(node, k, v) })
    for (const [k, v] of Object.entries(props)) {
      let now = v
      Object.defineProperty(node, k, {
        get: () => now,
        set: (x: unknown) => {
          now = x
          fake.log(['audioSet', node.name, k, x])
        },
      })
    }
  }
  class FeedbackDelay extends ToneNode {
    constructor(o: { delayTime?: unknown; feedback?: unknown; wet?: unknown } = {}) {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'FeedbackDelay', o])
      withParams(this, { delayTime: o.delayTime ?? 0.25, feedback: o.feedback ?? 0.125, wet: o.wet ?? 1 })
    }
  }
  class Reverb extends ToneNode {
    constructor(o: { decay?: unknown; wet?: unknown; preDelay?: unknown } = {}) {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'Reverb', o])
      withParams(this, { wet: o.wet ?? 1 }, { decay: o.decay ?? 1.5, preDelay: o.preDelay ?? 0.01 })
    }
  }
  /** A noise source: its colour a property, `start()` and `stop()` logged. */
  class Noise extends ToneNode {
    constructor(type: unknown = 'white') {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'Noise', type])
      withParams(this, { volume: 0 }, { type })
    }
    start(): this {
      fake.log(['audioCall', this.name, 'start'])
      return this
    }
    stop(): this {
      fake.log(['audioCall', this.name, 'stop'])
      return this
    }
  }
  class Panner3D extends ToneNode {
    constructor(o: { panningModel?: unknown; distanceModel?: unknown } = {}) {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'Panner3D', o])
      withParams(this, { positionX: 0, positionY: 0, positionZ: 0 }, { panningModel: o.panningModel ?? 'equalpower', rolloffFactor: 1, refDistance: 1 })
    }
  }
  class Filter extends ToneNode {
    constructor(o: { frequency?: unknown; type?: unknown; Q?: unknown; gain?: unknown } = {}) {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'Filter', o])
      withParams(this, { frequency: o.frequency ?? 350, Q: o.Q ?? 1, gain: o.gain ?? 0 }, { type: o.type ?? 'lowpass' })
    }
  }
  /** A started source, as Noise. */
  class Oscillator extends ToneNode {
    constructor(o: { frequency?: unknown; type?: unknown; volume?: unknown } = {}) {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'Oscillator', o])
      withParams(this, { frequency: o.frequency ?? 440, detune: 0, volume: o.volume ?? 0 }, { type: o.type ?? 'sine' })
    }
    /** Tone's raw oscillator, there once started: a periodic wave set on it is logged. */
    _oscillator: { setPeriodicWave(w: unknown): void } | null = null
    start(): this {
      fake.log(['audioCall', this.name, 'start'])
      this._oscillator = { setPeriodicWave: (w) => fake.log(['audioSet', this.name, 'periodicWave', nameOf(w)]) }
      return this
    }
    stop(): this {
      fake.log(['audioCall', this.name, 'stop'])
      return this
    }
  }
  class Distortion extends ToneNode {
    constructor(o: { distortion?: unknown; wet?: unknown } = {}) {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'Distortion', o])
      withParams(this, { wet: o.wet ?? 1 }, { distortion: o.distortion ?? 0.4 })
    }
  }
  class BitCrusher extends ToneNode {
    constructor(o: { bits?: unknown } = {}) {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'BitCrusher', o])
      withParams(this, { bits: o.bits ?? 4, wet: 1 })
    }
  }
  /** Its `reduction` a reading, in dB. */
  class Compressor extends ToneNode {
    constructor(o: Record<string, unknown> = {}) {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'Compressor', o])
      withParams(this, { threshold: o.threshold ?? -24, ratio: o.ratio ?? 12, attack: o.attack ?? 0.003, release: o.release ?? 0.25, knee: o.knee ?? 30 })
    }
    get reduction(): number {
      return fake.read(this.name, 1)[0]
    }
  }
  /** Its stages properties, its triggers logged, its `value` a reading (0–1). */
  class AmplitudeEnvelope extends ToneNode {
    constructor(o: Record<string, unknown> = {}) {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'AmplitudeEnvelope', o])
      withParams(this, {}, { attack: o.attack ?? 0.01, decay: o.decay ?? 0.1, sustain: o.sustain ?? 1, release: o.release ?? 0.5 })
    }
    triggerAttack(): this {
      fake.log(['audioCall', this.name, 'triggerAttack'])
      return this
    }
    triggerRelease(): this {
      fake.log(['audioCall', this.name, 'triggerRelease'])
      return this
    }
    get value(): number {
      return fake.read(this.name, 1, 'level')[0]
    }
  }
  /** `new PanVol(pan, volume)`. */
  class PanVol extends ToneNode {
    constructor(pan: unknown = 0, volume: unknown = 0) {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'PanVol', [pan, volume]])
      withParams(this, { pan, volume })
    }
  }
  /** A waveform of `size` samples, −1 to 1. */
  class Waveform extends ToneNode {
    constructor(readonly size = 1024) {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'Waveform', size])
    }
    getValue(): Float32Array {
      return Float32Array.from(fake.read(this.name, this.size, 'wave'))
    }
  }
  return { Gain, Signal, FFT, Meter, Follower, WaveShaper, Waveform, FeedbackDelay, Reverb, Noise, Panner3D, PanVol, Filter, Oscillator, Distortion, BitCrusher, Compressor, AmplitudeEnvelope }
}

/**
 * LATCH's own worklet modules loading (services/audio/worklets.ts's): Chrome finishes loading a
 * module in a later task, after the frame that asked, so they wait for the harness to land them
 * (`landWorkletModules`) as the frame ends. bellows' own modules load at once, as its recordings
 * have them.
 */
const loadingModules: Array<() => void> = []
/** Files `decodeAudioData` was handed this frame, answered after it (a browser decodes off the main thread). */
const decoding: Array<() => void> = []

/** `decodeAudioData` on the fake's context or an `OfflineAudioContext` at `rate`: logged, and answered after the frame. */
function decodeAudio(fake: FakeAudio, buf: ArrayBuffer, rate: number): Promise<object> {
  const bytes = new Uint8Array(buf.slice(0))
  fake.log(['audioDecode', bytes.length, fnv(bytes), rate])
  return new Promise((resolve, reject) => {
    decoding.push(() => {
      try {
        const audio = decodeWav(bytes, rate)
        const length = audio.channels[0].length
        resolve({
          sampleRate: audio.sampleRate,
          length,
          duration: length / audio.sampleRate,
          numberOfChannels: audio.channels.length,
          getChannelData: (c: number) => audio.channels[c],
        })
      } catch (e) {
        reject(e)
      }
    })
  })
}

/** A module of LATCH's own: a `text/javascript` blob (`blob:script/<n>` under the fake files). */
const isLatchModule = (url: string): boolean => url.startsWith('blob:script/') || resolveObjectURL(url)?.type === 'text/javascript'

/**
 * The frame over: every LATCH worklet module loading finishes, every file handed to
 * `decodeAudioData` is decoded, and what awaited them runs.
 */
export async function landWorkletModules(): Promise<void> {
  if (!loadingModules.length && !decoding.length) return
  for (const done of loadingModules.splice(0)) done()
  for (const done of decoding.splice(0)) done()
  await new Promise((r) => setImmediate(r))
}

/** A running context of `fake`'s: its nodes logged, its clock the fake's. */
function makeContext(fake: FakeAudio): object {
  const ctx = Object.assign(Object.create(FakeBaseAudioContext.prototype), {
    state: 'running',
    sampleRate: fake.sampleRate,
    destination: fake.destination,
    resume: async () => {},
    close: async () => {},
    decodeAudioData: (buf: ArrayBuffer) => decodeAudio(fake, buf, fake.sampleRate),
    audioWorklet: {
      addModule: (url: string) => (isLatchModule(url) ? new Promise<void>((r) => loadingModules.push(r)) : Promise.resolve()),
    },
    /** A periodic wave (Wavetable's custom waveform), named and logged with its real and imaginary parts. */
    createPeriodicWave(real: Float32Array, imag: Float32Array) {
      const n = new FakeAudioNode(fake, fake.next())
      fake.log(['audioNew', n.name, 'PeriodicWave', { real, imag }])
      return n
    },
    createGain() {
      const n = new FakeAudioNode(fake, fake.next()) as FakeAudioNode & { gain: FakeParam }
      fake.log(['audioNew', n.name, 'gain', 1])
      n.gain = new FakeParam(n, 'gain', 1)
      return n
    },
    createAnalyser() {
      const n = new FakeAudioNode(fake, fake.next())
      fake.log(['audioNew', n.name, 'analyser', null])
      // bellows sets its size and smoothing, which nothing reads back; Pitch Detect reads its
      // waveform.
      return Object.assign(n, {
        fftSize: 2048,
        smoothingTimeConstant: 0.8,
        getFloatTimeDomainData(buf: Float32Array) {
          buf.set(fake.read(n.name, buf.length, 'wave'))
        },
      })
    },
  })
  Object.defineProperty(ctx, 'currentTime', { get: () => fake.time })
  return ctx
}

/**
 * bellows' `AudioWorkletNode` on `fake`: its options logged as it's made, its port's messages as
 * posted. bellows-voice's articulator probe (`bellows-voice-probe`) is a worklet node of a plugin's,
 * logged as LATCH's own are; it is posted no frames (what a voice's tap reads isn't modelled), so a
 * probe reads none.
 */
function workletNode(fake: FakeAudio): unknown {
  return class extends FakeAudioNode {
    readonly port: { onmessage: unknown; postMessage(msg: unknown): void }
    constructor(_ctx: unknown, processor: string, options: { numberOfInputs?: number; numberOfOutputs?: number; processorOptions?: Record<string, unknown> }) {
      super(fake, fake.next())
      const p = options.processorOptions ?? {}
      if (processor === 'bellows-voice-probe') {
        fake.log(['audioNew', this.name, 'worklet', { processor, ...p }])
        this.port = { onmessage: null, postMessage: (msg: unknown) => fake.log(['audioPost', this.name, msg]) }
        return
      }
      fake.log(['audioNew', this.name, 'kernel', { processor, numberOfInputs: options.numberOfInputs, numberOfOutputs: options.numberOfOutputs, outputs: p.outputs, inputs: p.inputs, wasm: p.wasm instanceof WebAssembly.Module }])
      this.port = {
        onmessage: null,
        postMessage: (msg: unknown) => fake.log(['kernel', msg]),
      }
    }
  }
}

/** An audio tap's worklet node (services/audio/tap.ts): posted its blocks as the clock moves on. */
class TapNode extends FakeAudioNode {
  readonly port: { onmessage: ((e: { data: [Float32Array, Float32Array] }) => void) | null; postMessage(msg: unknown): void }
  /** The next block to post, and whether its port was told to stop. */
  private nextBlock: number
  private stopped = false
  constructor(fake: FakeAudio) {
    super(fake, fake.next())
    fake.log(['audioNew', this.name, 'worklet', { processor: 'latch-audio-tap' }])
    this.nextBlock = Math.floor((fake.time * SAMPLE_RATE) / TAP_BLOCK)
    this.port = {
      onmessage: null,
      postMessage: (msg: unknown) => {
        fake.log(['audioPost', this.name, msg])
        if (msg !== 'stop') throw new Error(`fakeAudio: a tap was posted ${String(msg)}`)
        this.stopped = true
      },
    }
  }
  /** The clock now at `t`: each block finished since, posted when something fed it. */
  advance(t: number): void {
    const due = Math.floor((t * SAMPLE_RATE) / TAP_BLOCK)
    for (; this.nextBlock < due; this.nextBlock++) {
      const block = this.stopped ? null : this.fake.block(this.name, this.nextBlock)
      if (block) this.port.onmessage?.({ data: [block, Float32Array.from(block)] })
    }
  }
}

type AudioCodeMessage = { code?: string; dispose?: boolean }
type AudioCodeProcess = (input: Float32Array[], output: Float32Array[], params: Record<string, unknown>) => void

/** An Audio Code's worklet node (services/audio/audioCode.ts): its processor run by render quantum. */
class AudioCodeNode extends FakeAudioNode {
  readonly port: { onmessage: ((e: { data: { error: string | null } }) => void) | null; postMessage(msg: AudioCodeMessage): void }
  /** P1–P4, k-rate: set at once (`setValueAtTime(v, now)`), logged as `audioSet`. */
  readonly parameters = new Map<string, { setValueAtTime(v: number): void }>()
  private posted: AudioCodeMessage[] = []
  private nextQuantum: number
  private readonly params: Record<string, number> = { p1: 0, p2: 0, p3: 0, p4: 0 }
  // The processor's own.
  private fn: AudioCodeProcess | null = null
  private state: Record<string, unknown> = {}
  private dead = false
  private readonly silent = [new Float32Array(QUANTUM), new Float32Array(QUANTUM)]
  constructor(fake: FakeAudio) {
    super(fake, fake.next())
    fake.log(['audioNew', this.name, 'worklet', { processor: 'latch-audio-code' }])
    this.nextQuantum = Math.floor((fake.time * SAMPLE_RATE) / QUANTUM)
    for (const p of Object.keys(this.params)) {
      this.parameters.set(p, {
        setValueAtTime: (v: number) => {
          fake.log(['audioSet', this.name, p, v])
          this.params[p] = v
        },
      })
    }
    this.port = {
      onmessage: null,
      postMessage: (msg: AudioCodeMessage) => {
        fake.log(['audioPost', this.name, msg])
        this.posted.push(msg)
      },
    }
  }
  /** Posted back, recorded as the frame's `workletPost` event as it's handed over. */
  private reply(error: string | null): void {
    if (!this.port.onmessage) return
    const data = { error }
    this.fake.event({ workletPost: [this.name, data] })
    this.port.onmessage({ data })
  }
  /** The processor's `compile(code)`. */
  private compile(code: string | undefined): void {
    this.fn = null
    this.state = {}
    if (!code) return
    try {
      const make = new Function('"use strict";\n' + code + '\n;return typeof process === "function" ? process : null') as () => AudioCodeProcess | null
      const fn = make()
      if (!fn) {
        this.reply('Define a function process(input, output, params)')
        return
      }
      this.fn = fn
      this.reply(null)
    } catch (err) {
      this.reply(String((err as Error | null)?.message || err))
    }
  }
  /** The clock now at `t`: the messages posted since, then each quantum finished since. */
  advance(t: number): void {
    for (const m of this.posted.splice(0)) {
      if (m.dispose) [this.dead, this.fn] = [true, null]
      else this.compile(m.code)
    }
    const due = Math.floor((t * SAMPLE_RATE) / QUANTUM)
    for (; this.nextQuantum < due; this.nextQuantum++) {
      if (this.dead || !this.fn) continue
      const frame = this.nextQuantum * QUANTUM
      const params = { ...this.params, sampleRate: SAMPLE_RATE, time: frame / SAMPLE_RATE, frame, state: this.state }
      try {
        const fn = this.fn
        fn(this.silent, [new Float32Array(QUANTUM), new Float32Array(QUANTUM)], params)
      } catch (err) {
        this.fn = null
        this.reply(String((err as Error | null)?.message || err))
      }
    }
  }
}

type LooperCommand = { cmd: string; barFrames?: number }

/** A Looper's worklet node (services/audio/looper.ts): its processor run by render quantum. */
class LooperNode extends FakeAudioNode {
  readonly port: { onmessage: ((e: { data: { mode: string; len: number; pos: number } }) => void) | null; postMessage(msg: LooperCommand): void }
  private posted: LooperCommand[] = []
  private nextQuantum: number
  // The processor's own: its loop's length and playhead in frames, mode, quanta run, and whether
  // it was disposed (process() then returns false and never runs again).
  private len = 0
  private pos = 0
  private mode = 'empty'
  private tick = 0
  private dead = false
  constructor(
    fake: FakeAudio,
    private readonly max: number,
  ) {
    super(fake, fake.next())
    fake.log(['audioNew', this.name, 'worklet', { processor: 'latch-looper', maxFrames: max }])
    this.nextQuantum = Math.floor((fake.time * SAMPLE_RATE) / QUANTUM)
    this.port = {
      onmessage: null,
      postMessage: (msg: LooperCommand) => {
        fake.log(['audioPost', this.name, msg])
        this.posted.push(msg)
      },
    }
  }
  /** A report posted back, recorded as the frame's `workletPost` event as it's handed over. */
  private report(): void {
    if (!this.port.onmessage) return
    const data = { mode: this.mode, len: this.len, pos: this.pos }
    this.fake.event({ workletPost: [this.name, data] })
    this.port.onmessage({ data })
  }
  private close(barFrames: number): void {
    let len = this.pos
    if (barFrames > 0) len = Math.min(this.max, Math.max(barFrames, Math.round(len / barFrames) * barFrames))
    this.len = Math.max(1, len)
    this.pos = 0
    this.mode = 'playing'
  }
  /** The processor's `command(m)`. */
  private command(m: LooperCommand): void {
    if (m.cmd === 'dispose') {
      this.dead = true
      return
    }
    if (m.cmd === 'record') [this.len, this.pos, this.mode] = [0, 0, 'recording']
    else if (m.cmd === 'close') {
      if (this.mode === 'recording') this.close(m.barFrames || 0)
    } else if (m.cmd === 'overdub') {
      if (this.len) this.mode = 'overdubbing'
    } else if (m.cmd === 'play') {
      if (this.len) {
        if (this.mode === 'stopped') this.pos = 0
        this.mode = 'playing'
      }
    } else if (m.cmd === 'stop') {
      if (this.len) this.mode = 'stopped'
    } else if (m.cmd === 'clear') [this.len, this.pos, this.mode] = [0, 0, 'empty']
    this.report()
  }
  /** The clock now at `t`: the commands posted since, then each quantum finished since. */
  advance(t: number): void {
    for (const m of this.posted.splice(0)) this.command(m)
    const due = Math.floor((t * SAMPLE_RATE) / QUANTUM)
    for (; this.nextQuantum < due; this.nextQuantum++) {
      if (this.dead) continue
      for (let i = 0; i < QUANTUM; i++) {
        if (this.mode === 'recording') {
          if (++this.pos >= this.max) {
            this.close(0)
            this.report()
          }
        } else if ((this.mode === 'playing' || this.mode === 'overdubbing') && this.len) {
          if (++this.pos >= this.len) this.pos = 0
        }
      }
      // A position report about ten times a second.
      if (++this.tick % 32 === 0) this.report()
    }
  }
}

/** The page's own timers, for every `setInterval` but bellows' clock (see `FakeAudio.tickClocks`). */
const realSetInterval = globalThis.setInterval
const realClearInterval = globalThis.clearInterval

export class FakeAudio {
  private made = 0
  /** bellows' clock timers (each kernel's 25 ms `setInterval`), run by `tickClocks`. */
  private clocks = new Map<object, () => void>()
  /** The master gain (`audioManager.getMasterOutput()`) and the speakers. */
  master!: ToneNode & { gain: FakeParam }
  destination!: FakeAudioNode
  /** The context's clock: the frame's time. Moving it on posts the taps what they captured. */
  get time(): number {
    return this.clock
  }
  set time(t: number) {
    this.clock = t
    for (const tap of this.taps) tap.advance(t)
  }
  private clock = 0
  private taps = new Set<TapNode | LooperNode | AudioCodeNode>()
  private context!: object
  /** The context's sample rate. */
  readonly sampleRate = SAMPLE_RATE
  readonly tone: Record<string, unknown>
  readonly audioManager: Record<string, unknown>
  /** Every call, logged once its effect on the graph is noted. */
  readonly log: Log
  /** What feeds each node, by name; and how many times each has been read. */
  private feeds = new Map<string, Set<string>>()
  private reads = new Map<string, number>()
  /** `audioManager`'s microphone, whether it started, and how the next open goes (an error's name, or null). */
  private mic: ToneNode | null = null
  private micStarted = false
  micRefusal: string | null = null

  /** What happened before a frame, for the recording (a Looper's reports); dropped if not given. */
  readonly event: (e: NetEvent) => void

  constructor(log: Log, event: (e: NetEvent) => void = () => {}) {
    this.event = event
    this.log = (call) => {
      this.note(call)
      log(call)
    }
    this.tone = {
      ...toneClasses(this),
      connect: (from: unknown, to: unknown, output = 0, input = 0) => {
        this.log(['audioConnect', nameOf(from), nameOf(to), output, input])
      },
      disconnect: (from: unknown, to?: unknown) => {
        this.log(['audioDisconnect', nameOf(from), to === undefined ? null : nameOf(to)])
      },
      // Tone's context: the raw one, and what the audio tap asks of it.
      getContext: () => ({
        rawContext: this.context,
        sampleRate: this.sampleRate,
        state: 'running',
        createAudioWorkletNode: (processor: string, options: { processorOptions?: { maxFrames?: number } }) => {
          const node =
            processor === 'latch-looper'
              ? new LooperNode(this, options.processorOptions?.maxFrames ?? 0)
              : processor === 'latch-audio-code'
                ? new AudioCodeNode(this)
                : processor === 'latch-audio-tap'
                  ? new TapNode(this)
                  : null
          if (!node) throw new Error(`fakeAudio: no worklet ${processor}`)
          this.taps.add(node)
          return node
        },
      }),
      start: async () => {},
    }
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the getters' `this` is the manager
    const self = this
    this.audioManager = {
      initialize: async () => {},
      getMasterOutput: () => this.master,
      get hasMicrophone() {
        return self.mic !== null && self.micStarted
      },
      get microphoneSource() {
        return self.mic
      },
      // AudioManager's: the open one closed, a new `UserMedia` made and opened.
      requestMicrophoneAccess: async () => {
        if (this.mic) {
          this.log(['micClose', this.mic.name])
          this.mic = null
        }
        const mic = new ToneNode(this, this.next())
        this.log(['audioNew', mic.name, 'UserMedia', null])
        this.mic = mic
        this.micStarted = false
        this.log(['micOpen', mic.name, this.micRefusal])
        if (this.micRefusal !== null) throw new DOMException('Permission denied', this.micRefusal)
        this.micStarted = true
        return mic
      },
    }
    this.reset()
  }

  /** A story's upstream audio (`{ $audio: name }`): a Tone node made before the story, unlogged. */
  source(name: string): ToneNode {
    return (this.sources.get(name) ?? this.sources.set(name, new ToneNode(this, name)).get(name))!
  }
  private sources = new Map<string, ToneNode>()

  /** A connection made or broken, or a node disposed (and so disconnected): kept in `feeds`. */
  private note(call: NetCall): void {
    const [kind, a, b] = call as [string, string, string | null]
    if (kind === 'audioConnect') {
      const into = this.feeds.get(b!) ?? this.feeds.set(b!, new Set()).get(b!)!
      into.add(a)
    } else if (kind === 'audioDisconnect') {
      if (b === null) for (const into of this.feeds.values()) into.delete(a)
      else this.feeds.get(b)?.delete(a)
    } else if (kind === 'audioDispose') {
      for (const into of this.feeds.values()) into.delete(a)
      this.feeds.delete(a)
    }
  }

  /**
   * An analysis node's reading, `n` values, logged: silence when nothing feeds it but `silence…`
   * sources; else noise seeded by the node, its feeds (sorted) and the read's count. In dB (byte
   * 0 → −Infinity, b → b/2 − 120: −119.5 to 7.5 dB), a waveform's b/128 − 1 or a gain's b/256
   * (silence 0 for both), each exact in a Float32. A `level` (an envelope's) is a gain's, fed or not.
   */
  read(name: string, n: number, mode: 'db' | 'wave' | 'gain' | 'level' = 'db'): number[] {
    this.log(['audioRead', name])
    const count = (this.reads.get(name) ?? 0) + 1
    this.reads.set(name, count)
    const feeds = [...(this.feeds.get(name) ?? [])].filter((f) => !f.startsWith('silence')).sort()
    if (!feeds.length && mode !== 'level') return new Array<number>(n).fill(mode === 'db' ? -Infinity : 0)
    if (mode === 'wave' && feeds.every((f) => f.startsWith('saw:'))) {
      const end = Math.floor(this.time * SAMPLE_RATE)
      return Array.from({ length: n }, (_, j) => feeds.reduce((v, f) => v + saw(f, end - n + j), 0))
    }
    const bytes = [...readNoise(`${name}<${feeds.join(',')}#${count}`, n)]
    return bytes.map((b) => (mode === 'wave' ? b / 128 - 1 : mode === 'gain' || mode === 'level' ? b / 256 : b === 0 ? -Infinity : b / 2 - 120))
  }

  /**
   * Block `b` of what feeds tap `name` (1024 samples from sample 1024·b): none when nothing does,
   * else its sources summed in name order, a `silence…` one nothing, a `saw:` one its sawtooths,
   * any other noise seeded by the source and the block (8-bit, as a waveform reads it).
   */
  block(name: string, b: number): Float32Array | null {
    const feeds = [...(this.feeds.get(name) ?? [])].sort()
    if (!feeds.length) return null
    const sum = new Array<number>(TAP_BLOCK).fill(0)
    for (const f of feeds) {
      if (f.startsWith('silence')) continue
      const noise = f.startsWith('saw:') ? null : readNoise(`${f}@${b}`, TAP_BLOCK)
      for (let j = 0; j < TAP_BLOCK; j++) sum[j] += noise ? noise[j] / 128 - 1 : saw(f, b * TAP_BLOCK + j)
    }
    return Float32Array.from(sum)
  }

  /** The next node's name. */
  next(): string {
    return `a${++this.made}`
  }

  /** A fresh page's audio: nothing made, the master and speakers there (unlogged), the clock at 0. */
  reset(): void {
    this.made = 0
    this.clocks.clear()
    this.taps.clear()
    loadingModules.length = 0
    decoding.length = 0
    this.time = 0
    this.sources.clear()
    this.feeds.clear()
    this.reads.clear()
    this.mic = null
    this.micStarted = false
    this.micRefusal = null
    const master = new ToneNode(this, 'master') as ToneNode & { gain: FakeParam }
    master.gain = new FakeParam(master, 'gain', 1)
    this.master = master
    this.destination = new FakeAudioNode(this, 'destination')
    this.context = makeContext(this)
  }

  /** The Web Audio globals bellowsjs and the manager check against, and bellows' worklet node. */
  install(): void {
    const g = globalThis as Record<string, unknown>
    g.BaseAudioContext = FakeBaseAudioContext
    g.AudioNode = FakeAudioNode
    g.AudioWorkletNode = workletNode(this)
    // A file decoded at a rate of its own (bellows-granular's `new OfflineAudioContext(1, 1, 48000)`).
    const decode = (buf: ArrayBuffer, rate: number) => decodeAudio(this, buf, rate)
    g.OfflineAudioContext = class {
      readonly sampleRate: number
      constructor(_channels: number, _length: number, rate: number) {
        this.sampleRate = rate
      }
      decodeAudioData(buf: ArrayBuffer) {
        return decode(buf, this.sampleRate)
      }
    }
    // bellows' clock timer is kept for `tickClocks`; every other interval is the page's.
    g.setInterval = ((fn: () => void, ms?: number, ...args: unknown[]) => {
      if (ms === 25 && /bellowsjs/.test(new Error().stack ?? '')) {
        const id = {}
        this.clocks.set(id, fn)
        return id
      }
      return realSetInterval(fn, ms, ...args)
    }) as typeof setInterval
    g.clearInterval = ((id?: unknown) => {
      if (!(typeof id === 'object' && id !== null && this.clocks.delete(id))) realClearInterval(id as number)
    }) as typeof clearInterval
  }

  /**
   * bellows' clock timer, run once (its lookahead scheduler, `scheduler.tick(ctx.currentTime)`
   * while the transport runs). A browser runs the 25 ms timer as it likes between frames; a
   * recording runs it once at the start of each frame, after the frame's time is set and its
   * timers have fired, as the native host does (`Shared::frame_start`).
   */
  tickClocks(): void {
    for (const tick of [...this.clocks.values()]) tick()
  }
}
