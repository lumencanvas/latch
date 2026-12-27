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
 * - `['audioCall', name, method]`: a source's `start()` or `stop()`; a Player's `start` and
 *   `restart` add the offset given (`null` for none).
 * - `['audioPost', name, message]`: a message posted to a worklet node's port (an audio tap's
 *   `'stop'`, a Looper's commands).
 * - `['audioDispose', name]`.
 * - `['audioRead', name]`: an analysis node read (`getValue()`: an FFT's bins, a meter's level).
 * - `['micClose', name]`, `['micOpen', name, refusal]`: `audioManager`'s microphone (a `UserMedia`,
 *   made as `['audioNew', name, 'UserMedia', null]`) closed, and opened: refused with the error
 *   named, or not (null), as the story set (`{ micRefuse }`; granted unless it says).
 * - `['kernel', message]`: a message posted to bellows' kernel.
 * - `['captureNew', n, refusal]`, `['captureSource', n, stream]`, `['captureClose', n]`:
 *   AudioBufferService's own context (services/audio/AudioBufferService.ts's `new AudioContext()`)
 *   made, refused with the error named as a story set (`{ captureRefuse }`) or not (null); the
 *   stream it listens to joined to its script processor (the stream's node: a Tone context's
 *   `MediaStreamDestination`, logged as `['audioNew', name, 'MediaStreamDestination', null]`, or
 *   the microphone, whose `UserMedia` holds its own stream once open); and closed. As the clock
 *   moves on, its processor is handed each 2048-frame chunk finished since the stream was joined
 *   (chunk c is frames 2048·c to 2048·c + 2047 of the fake context's clock: blocks 2c and 2c + 1 of
 *   what feeds the stream, as a tap's are; silence when nothing does).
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
 * sawtooths, a `talk:<hz>@<from>-<to>,…` one a sawtooth during those seconds of the clock and
 * nothing between, a `silence…` one nothing, any other noise seeded by the source and the block. Left and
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
// The whole module, read when asked: the pixel checks bring this file into a page, which hasn't got it.
import buffer from 'node:buffer'
import type { NetCall, NetEvent } from './vectorFormat'
import { readNoise } from './hashes'
import { decodeWav, fnv } from './fakeDecode'
import { StateTimeline } from 'tone/build/esm/core/util/StateTimeline.js'

const HANDLE = Symbol.for('latch.handle')

/** The context's sample rate, Hz. */
const SAMPLE_RATE = 48000
/** An audio tap's block, in samples (services/audio/tap.ts's `TAP_BLOCK`). */
const TAP_BLOCK = 1024
/** A render quantum, in frames. */
const QUANTUM = 128
/** AudioBufferService's script processor's buffer, in frames. */
const CAPTURE_CHUNK = 2048
/** PCM capture's block (services/capture/pcmCapture.ts's worklet), in frames. */
const PCM_BLOCK = 4096
/** Tone's lookahead (a `Context`'s `lookAhead`, 0.1 s unless set; LATCH doesn't): `Tone.now()` is the clock plus it. */
const LOOK_AHEAD = 0.1

// Tone's comparisons (core/util/Math.ts), within a microsecond.
const EPSILON = 1e-6
const EQ = (a: number, b: number): boolean => Math.abs(a - b) < EPSILON
const GT = (a: number, b: number): boolean => a > b + EPSILON
const GTE = (a: number, b: number): boolean => GT(a, b) || EQ(a, b)
const LT = (a: number, b: number): boolean => a + EPSILON < b

/** An `AudioBuffer`'s face: a decoded file's, or one `createBuffer` made. */
interface AudioData {
  readonly numberOfChannels: number
  readonly length: number
  readonly sampleRate: number
  readonly duration: number
  getChannelData(c: number): Float32Array
}

/** `createBuffer(channels, length, rate)`: silent channels, filled by `copyToChannel`. */
class FakeAudioBuffer implements AudioData {
  private readonly channels: Float32Array[]
  constructor(
    readonly numberOfChannels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length))
  }
  get duration(): number {
    return this.length / this.sampleRate
  }
  getChannelData(c: number): Float32Array {
    return this.channels[c]
  }
  /** As far as both reach (a longer source's tail dropped). */
  copyToChannel(source: Float32Array, c: number, at = 0): void {
    this.channels[c].set(source.subarray(0, Math.max(0, this.length - at)), at)
  }
}

/**
 * What a player is given to play, as it holds it (reversed in place while Reverse is on): its
 * channels one after another (`stride` frames each, `count` of them), hashed past 48 numbers as
 * a float buffer between nodes is.
 */
function bufferValue(b: AudioData): { data: Float32Array; stride: number; count: number; sampleRate: number } {
  const data = new Float32Array(b.length * b.numberOfChannels)
  for (let c = 0; c < b.numberOfChannels; c++) data.set(b.getChannelData(c), c * b.length)
  return { data, stride: b.length, count: b.numberOfChannels, sampleRate: b.sampleRate }
}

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
  /**
   * Tone 15's `ToneAudioBuffer` (core/context/ToneAudioBuffer.ts): an `AudioBuffer` held, its
   * samples reversed in place while `reverse` is on, and a loaded one handed over by sharing it.
   */
  class ToneAudioBuffer {
    private _buffer: AudioData | undefined
    private _reversed = false
    constructor(buffer?: AudioData | ToneAudioBuffer) {
      if (buffer) this.set(buffer)
    }
    set(buffer: AudioData | ToneAudioBuffer): this {
      if (buffer instanceof ToneAudioBuffer) {
        // Tone waits on an unloaded one's `onload`; nothing here hands one over unloaded.
        if (!buffer.loaded) throw new Error('fakeAudio: an unloaded ToneAudioBuffer set')
        this._buffer = buffer.get()
      } else this._buffer = buffer
      if (this._reversed) this.flip()
      return this
    }
    get(): AudioData | undefined {
      return this._buffer
    }
    private flip(): void {
      if (this.loaded) for (let c = 0; c < this.numberOfChannels; c++) this.getChannelData(c).reverse()
    }
    get loaded(): boolean {
      return this.length > 0
    }
    get duration(): number {
      return this._buffer ? this._buffer.duration : 0
    }
    get length(): number {
      return this._buffer ? this._buffer.length : 0
    }
    get numberOfChannels(): number {
      return this._buffer ? this._buffer.numberOfChannels : 0
    }
    get sampleRate(): number {
      return this._buffer ? this._buffer.sampleRate : fake.sampleRate
    }
    getChannelData(c: number): Float32Array {
      return this._buffer ? this._buffer.getChannelData(c) : new Float32Array(0)
    }
    get reverse(): boolean {
      return this._reversed
    }
    set reverse(rev: boolean) {
      if (this._reversed !== rev) {
        this._reversed = rev
        this.flip()
      }
    }
    dispose(): this {
      this._buffer = undefined
      return this
    }
  }

  /**
   * One of a player's `ToneBufferSource`s (source/buffer/ToneBufferSource.ts, OneShotSource.ts):
   * Tone's own bookkeeping, and where its Web Audio source is. A stop schedules Tone's context
   * timeout (`context.setTimeout`, due at `now() + stopTime − currentTime`); the source itself
   * plays from its offset at its rate from its start (a rate set at `now()` from then), wrapping
   * in its loop while it loops, and ends at the buffer's end when it doesn't. Either end runs
   * `onended` (the player's `_onSourceEnd`) once, when the clock has passed it: Tone's ticker and
   * the source's `ended` event both run between frames, so here as the clock moves on.
   */
  class BufferSource {
    loop: boolean
    loopStart: number
    loopEnd: number
    private timeoutDue: number | null = null
    private sourceStarted = false
    private sourceStopped = false
    private ended = false
    /** The Web Audio source: from `playAt`, where it is (`pos`) as of `at`, its rate, and rates set for later. */
    private playAt = 0
    private pos = 0
    private at = 0
    private rate: number
    private rates: Array<[number, number]> = []
    constructor(
      private readonly player: { sourceEnded(s: BufferSource): void },
      private readonly duration: number,
      o: { loop: boolean; loopStart: number; loopEnd: number; playbackRate: number },
    ) {
      this.loop = o.loop
      this.loopStart = o.loopStart
      this.loopEnd = o.loopEnd
      this.rate = o.playbackRate
    }
    start(time: number, offset: number | undefined, duration?: number): void {
      let at = Math.max(offset ?? (this.loop ? this.loopStart : 0), 0)
      if (this.loop) {
        const loopEnd = this.loopEnd || this.duration
        const loopDuration = loopEnd - this.loopStart
        if (GTE(at, loopEnd)) at = ((at - this.loopStart) % loopDuration) + this.loopStart
        if (EQ(at, this.duration)) at = 0
      }
      // The Web Audio source's loop end: Tone's, or the buffer's end.
      this.loopEnd = this.loopEnd || this.duration
      if (LT(at, this.duration)) {
        this.sourceStarted = true
        this.playAt = time
        this.pos = at
        this.at = time
      }
      if (duration !== undefined) this.stop(time + Math.max(duration, 0))
    }
    stop(time: number): void {
      this.cancelStop()
      const stopTime = Math.max(time, fake.now())
      this.timeoutDue = fake.now() + (stopTime - fake.time)
    }
    cancelStop(): void {
      this.timeoutDue = null
    }
    setLoop(loop: boolean): void {
      this.loop = loop
      if (this.sourceStarted) this.cancelStop()
    }
    /** `playbackRate.setValueAtTime(rate, now())`. */
    setRate(rate: number): void {
      this.rates.push([fake.now(), rate])
    }
    /** The Web Audio source's loop, as the spec bounds it: Tone's points, or the whole buffer. */
    private region(): [number, number] {
      const end = Math.min(this.loopEnd, this.duration)
      return this.loopStart >= 0 && end > 0 && this.loopStart < end ? [this.loopStart, end] : [0, this.duration]
    }
    /** The source played on to `t`: true when it reached the buffer's end, not looping. */
    private playTo(t: number): boolean {
      while (this.at < t) {
        if (this.at < this.playAt) {
          this.at = Math.min(this.playAt, t)
          continue
        }
        const next = this.rates.length && this.rates[0][0] < t ? Math.max(this.rates[0][0], this.at) : t
        const span = next - this.at
        if (!this.loop && this.rate > 0 && this.pos + span * this.rate >= this.duration) return true
        this.pos += span * this.rate
        if (this.loop) {
          const [start, end] = this.region()
          if (this.pos >= end && end > start) this.pos = start + ((this.pos - start) % (end - start))
        }
        this.at = next
        if (this.rates.length && this.rates[0][0] <= this.at) this.rate = this.rates.shift()![1]
      }
      return false
    }
    /** The clock now at `t`: Tone's timeout, or the source's end, if passed. */
    advance(t: number): void {
      if (this.ended) return
      const timedOut = this.timeoutDue !== null && this.timeoutDue <= fake.now()
      const reachedEnd = !timedOut && this.sourceStarted && !this.sourceStopped && this.playTo(t)
      if (timedOut || reachedEnd) {
        this.sourceStopped = true
        this.ended = true
        this.player.sourceEnded(this)
      }
    }
    dispose(): void {
      this.ended = true
    }
  }

  /**
   * Tone 15's `Player` (source/buffer/Player.ts, on source/Source.ts), what the node reaches of
   * it: a URL fetched and decoded (each logged as the network's and the decoder's), the samples
   * it's given logged as an `audioSet` of its `buffer`, its settings logged as set, and
   * `start(time, offset)`, `restart(time, offset)` and `stop()` logged as calls with the offset.
   * Its state is Tone's own `StateTimeline`, read at `now()`: a start without looping ends at the
   * clip's end, at its rate; setting the rate (or turning the loop on) cancels that end, and then
   * the state ends when its last source does.
   */
  class Player extends ToneNode {
    readonly volume: FakeParam
    autostart: boolean
    private readonly _buffer = new ToneAudioBuffer()
    private _loop: boolean
    private _loopStart = 0
    private _loopEnd = 0
    private _playbackRate: number
    private readonly _state = new StateTimeline('stopped')
    private readonly sources = new Set<BufferSource>()
    constructor(given: Record<string, unknown> | ToneAudioBuffer = {}) {
      super(fake, fake.next())
      // `new Player(buffer)` (Split Stems' stems): Tone takes it as the options' `url`, set at once.
      const buffer = given instanceof ToneAudioBuffer ? given : undefined
      const o: Record<string, unknown> = buffer ? {} : (given as Record<string, unknown>)
      fake.log(['audioNew', this.name, 'Player', Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v !== 'function'))])
      this._state.memory = 100
      this._state.increasing = true
      this.volume = new FakeParam(this, 'volume', o.volume ?? 0)
      this.autostart = (o.autostart as boolean | undefined) ?? false
      this._loop = (o.loop as boolean | undefined) ?? false
      this._playbackRate = (o.playbackRate as number | undefined) ?? 1
      const onload = (o.onload as (() => void) | undefined) ?? (() => {})
      const onerror = (o.onerror as ((e: unknown) => void) | undefined) ?? (() => {})
      if (buffer) {
        this._buffer.set(buffer)
        fake.log(['audioSet', this.name, 'buffer', bufferValue(this._buffer.get()!)])
      } else if (typeof o.url === 'string') this.load(o.url, onload).catch(onerror)
      else if (o.url) throw new Error('fakeAudio: a Player given a URL that is not a string')
      fake.players.add(this)
    }
    /** `ToneAudioBuffer.load(url)` and its `onload`: the player's `_onload`, which autostarts. */
    private async load(url: string, onload: () => void): Promise<void> {
      const response = (await fetch(url)) as { ok: boolean; arrayBuffer(): Promise<ArrayBuffer> }
      if (!response.ok) throw new Error(`could not load url: ${url}`)
      const audio = (await decodeAudio(fake, await response.arrayBuffer(), fake.sampleRate)) as AudioData
      // A player disposed while it loaded carries on in Tone: its buffer set and its `onload` run
      // (the node's: Loading goes false), its autostart a start nothing hears. Only the callback
      // reaches the node, so only that runs here.
      if (!this.disposed) {
        this._buffer.set(audio)
        fake.log(['audioSet', this.name, 'buffer', bufferValue(this._buffer.get()!)])
      }
      onload()
      if (this.autostart && !this.disposed) this.start()
    }
    get state(): string {
      return this._state.getValueAtTime(fake.now())
    }
    get loaded(): boolean {
      return this._buffer.loaded
    }
    get buffer(): ToneAudioBuffer {
      return this._buffer
    }
    set buffer(b: ToneAudioBuffer) {
      this._buffer.set(b)
      fake.log(['audioSet', this.name, 'buffer', bufferValue(this._buffer.get()!)])
    }
    get reverse(): boolean {
      return this._buffer.reverse
    }
    set reverse(rev: boolean) {
      fake.log(['audioSet', this.name, 'reverse', rev])
      this._buffer.reverse = rev
    }
    get loop(): boolean {
      return this._loop
    }
    set loop(loop: boolean) {
      fake.log(['audioSet', this.name, 'loop', loop])
      if (this._loop === loop) return
      this._loop = loop
      for (const s of this.sources) s.setLoop(loop)
      if (loop) {
        const stop = this._state.getNextState('stopped', fake.now())
        if (stop) this._state.cancel(stop.time)
      }
    }
    get playbackRate(): number {
      return this._playbackRate
    }
    set playbackRate(rate: number) {
      fake.log(['audioSet', this.name, 'playbackRate', rate])
      this._playbackRate = rate
      const stop = this._state.getNextState('stopped', fake.now()) as { time: number; implicitEnd?: boolean } | undefined
      if (stop?.implicitEnd) {
        this._state.cancel(stop.time)
        for (const s of this.sources) s.cancelStop()
      }
      for (const s of this.sources) s.setRate(rate)
    }
    get loopStart(): number {
      return this._loopStart
    }
    set loopStart(t: number) {
      fake.log(['audioSet', this.name, 'loopStart', t])
      this._loopStart = t
      if (this.loaded) assertRange(t, 0, this._buffer.duration)
      for (const s of this.sources) s.loopStart = t
    }
    get loopEnd(): number {
      return this._loopEnd
    }
    set loopEnd(t: number) {
      fake.log(['audioSet', this.name, 'loopEnd', t])
      this._loopEnd = t
      if (this.loaded) assertRange(t, 0, this._buffer.duration)
      for (const s of this.sources) s.loopEnd = t
    }
    /** Source.start: a restart when already started at that time. */
    start(time?: number, offset?: number): this {
      fake.log(['audioCall', this.name, 'start', offset ?? null])
      if (this.disposed) throw new Error('fakeAudio: a disposed Player started')
      const t = Math.max(time ?? fake.now(), fake.time)
      if (this._state.getValueAtTime(t) === 'started') {
        if (!GT(t, this._state.get(t)!.time)) throw new Error('Start time must be strictly greater than previous start time')
        this._state.cancel(t)
        this._state.setStateAtTime('started', t)
        this.restartAt(t, offset)
      } else {
        this._state.setStateAtTime('started', t)
        this.startSource(t, offset)
      }
      return this
    }
    restart(time?: number, offset?: number): this {
      fake.log(['audioCall', this.name, 'restart', offset ?? null])
      this.restartAt(time ?? fake.now(), offset)
      return this
    }
    /** Source.restart: only when started; the newest source stopped, a new one started. */
    private restartAt(t: number, offset?: number): void {
      if (this._state.getValueAtTime(t) !== 'started') return
      this._state.cancel(t)
      ;[...this.sources].pop()?.stop(t)
      this.startSource(t, offset)
    }
    stop(time?: number): this {
      fake.log(['audioCall', this.name, 'stop'])
      const t = Math.max(time ?? fake.now(), fake.time)
      if (this._state.getValueAtTime(t) === 'started' || this._state.getNextState('started', t) !== undefined) {
        for (const s of this.sources) s.stop(t)
        this._state.cancel(t)
        this._state.setStateAtTime('stopped', t)
      }
      return this
    }
    /** Player._start: a new source; without looping, the state's end at the clip's end. */
    private startSource(t: number, offset?: number): void {
      const at = offset ?? (this._loop ? this._loopStart : 0)
      const duration = Math.max(this._buffer.duration - at, 0) / this._playbackRate
      if (!this._buffer.loaded) throw new Error('buffer is either not set or not loaded')
      const source = new BufferSource(this, this._buffer.duration, { loop: this._loop, loopStart: this._loopStart, loopEnd: this._loopEnd, playbackRate: this._playbackRate })
      if (!this._loop) {
        this._state.cancel(t + duration)
        this._state.setStateAtTime('stopped', t + duration, { implicitEnd: true })
      }
      this.sources.add(source)
      if (this._loop) source.start(t, at)
      else source.start(t, at, duration)
    }
    /** Player._onSourceEnd. */
    sourceEnded(s: BufferSource): void {
      this.sources.delete(s)
      if (this.sources.size === 0 && this._state.getValueAtTime(fake.now()) === 'started') {
        this._state.cancel(fake.now())
        this._state.setStateAtTime('stopped', fake.now())
      }
    }
    /** The clock moved on: its sources' ends. */
    advance(t: number): void {
      if (this.disposed) return
      for (const s of [...this.sources]) s.advance(t)
    }
    dispose(): this {
      for (const s of this.sources) s.dispose()
      this.sources.clear()
      this._buffer.dispose()
      fake.players.delete(this)
      return super.dispose()
    }
  }
  return { Gain, Signal, FFT, Meter, Follower, WaveShaper, Waveform, FeedbackDelay, Reverb, Noise, Panner3D, PanVol, Filter, Oscillator, Distortion, BitCrusher, Compressor, AmplitudeEnvelope, Player, ToneAudioBuffer }
}

/** Tone's `assertRange` (core/util/Debug.ts). */
function assertRange(value: number, gte: number, lte = Infinity): void {
  if (!(gte <= value && value <= lte)) throw new RangeError(`Value must be within [${gte}, ${lte}], got: ${value}`)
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
const isLatchModule = (url: string): boolean => url.startsWith('blob:script/') || buffer.resolveObjectURL(url)?.type === 'text/javascript'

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
    /** An `AudioBuffer` to fill (Audio Player's copies and recordings): made, not logged; logged as a player is given it. */
    createBuffer(channels: number, length: number, rate: number) {
      return new FakeAudioBuffer(channels, length, rate)
    },
    /** A periodic wave (Wavetable's custom waveform), named and logged with its real and imaginary parts. */
    createPeriodicWave(real: Float32Array, imag: Float32Array) {
      const n = new FakeAudioNode(fake, fake.next())
      fake.log(['audioNew', n.name, 'PeriodicWave', { real, imag }])
      return n
    },
    /**
     * A stream's sound as a node (Screen Capture's shared audio): logged with the stream's handle
     * (`display#<n>`).
     */
    createMediaStreamSource(stream: MediaStream) {
      const n = new FakeAudioNode(fake, fake.next())
      fake.log(['audioNew', n.name, 'MediaStreamSource', (stream as unknown as { [HANDLE]?: string })[HANDLE] ?? null])
      return n
    },
    /** A `<video>`'s sound as a node (Video Player's): logged with the element's handle (`video#<n>`). */
    createMediaElementSource(element: HTMLMediaElement) {
      const n = new FakeAudioNode(fake, fake.next())
      fake.log(['audioNew', n.name, 'MediaElementSource', (element as unknown as { [HANDLE]?: string })[HANDLE] ?? null])
      return n
    },
    /** A stream of what is connected to it (AudioBufferService listening to a Tone node). */
    createMediaStreamDestination() {
      const n = new FakeAudioNode(fake, fake.next())
      fake.log(['audioNew', n.name, 'MediaStreamDestination', null])
      return Object.assign(n, { stream: fakeStream(n.name) })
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
      // waveform, Lip Sync its waveform and spectrum.
      return Object.assign(n, {
        fftSize: 2048,
        smoothingTimeConstant: 0.8,
        context: { sampleRate: fake.sampleRate },
        getFloatTimeDomainData(buf: Float32Array) {
          buf.set(fake.read(n.name, buf.length, 'wave'))
        },
        // Lip Sync reads its spectrum as bytes.
        getByteFrequencyData(buf: Uint8Array) {
          buf.set(fake.read(n.name, buf.length, 'byte'))
        },
      })
    },
  })
  Object.defineProperty(ctx, 'currentTime', { get: () => fake.time })
  return ctx
}

const STREAM = Symbol('latch.stream')

/** A `MediaStream` of the fake's (to `instanceof`): the node whose sound it carries. */
function fakeStream(node: string): MediaStream {
  // Its one audio track (a recorder's), naming the stream's node.
  const track = { kind: 'audio', [STREAM]: node, stop() {} }
  return Object.assign(Object.create(MediaStream.prototype), {
    [STREAM]: node,
    getAudioTracks: () => [track],
    getVideoTracks: () => [],
    getTracks: () => [track],
  }) as MediaStream
}

/** The node a fake stream's audio track carries, or null for any other track. */
export function trackNode(track: unknown): string | null {
  return (track as { [STREAM]?: string } | null)?.[STREAM] ?? null
}

/**
 * AudioBufferService's own `AudioContext` on `fake` (see the calls above): at the fake's rate, with
 * what the service asks of it. Only joining a stream's source to its script processor does
 * anything; the analyser and gains are never read.
 */
function captureContext(fake: FakeAudio): unknown {
  const inert = () => ({ fftSize: 2048, smoothingTimeConstant: 0.8, gain: { value: 1 }, connect() {}, disconnect() {} })
  return class {
    readonly sampleRate = SAMPLE_RATE
    state = 'running'
    readonly destination = {}
    private readonly n: number
    private pump: CapturePump | null = null
    constructor() {
      this.n = fake.captureNew()
    }
    createAnalyser = inert
    createGain = inert
    createScriptProcessor(size: number) {
      if (size !== CAPTURE_CHUNK) throw new Error(`fakeAudio: a script processor of ${size}`)
      return { onaudioprocess: null, connect() {}, disconnect() {} }
    }
    createMediaStreamSource(stream: MediaStream) {
      const node = (stream as unknown as { [STREAM]?: string })[STREAM]
      if (node === undefined) throw new Error('fakeAudio: a stream not of the fake')
      return {
        connect: (to: { onaudioprocess?: unknown }) => {
          if (!('onaudioprocess' in to)) return
          fake.log(['captureSource', this.n, node])
          this.pump = new CapturePump(fake, node, to as CapturePump['processor'])
          fake.pumps.add(this.pump)
        },
        disconnect() {},
      }
    }
    close() {
      this.state = 'closed'
      fake.log(['captureClose', this.n])
      if (this.pump) fake.pumps.delete(this.pump)
      return Promise.resolve()
    }
  }
}

/** A capture context's stream joined to its script processor: handed its chunks as the clock moves on. */
class CapturePump {
  private nextChunk: number
  constructor(
    private readonly fake: FakeAudio,
    private readonly stream: string,
    readonly processor: { onaudioprocess: ((e: { inputBuffer: { getChannelData(c: number): Float32Array } }) => void) | null },
  ) {
    this.nextChunk = Math.floor((fake.time * SAMPLE_RATE) / CAPTURE_CHUNK)
  }
  advance(t: number): void {
    const due = Math.floor((t * SAMPLE_RATE) / CAPTURE_CHUNK)
    for (; this.nextChunk < due; this.nextChunk++) {
      const chunk = this.fake.captureChunk(this.stream, this.nextChunk)
      this.processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => chunk } })
    }
  }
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

/**
 * PCM capture's worklet node (services/capture/pcmCapture.ts, `latch-pcm-tap`), as its processor
 * runs: from the quantum it was made in, each quantum's frames of what feeds it (left and right
 * alike, as an audio tap's; silence when nothing does) fill a 4096-frame block, posted when full;
 * `'stop'` is taken before the next quantum, posting the part filled (if any) and ending it. Each
 * post is recorded as the frame's `workletPost` event as the clock reaches it.
 */
class PcmTapNode extends FakeAudioNode {
  readonly port: { onmessage: ((e: { data: Float32Array[] }) => void) | null; postMessage(msg: unknown): void }
  /** The next frame to capture (from the context's start), the block filling, how full, and the state. */
  private frame: number
  private readonly fill = [new Float32Array(PCM_BLOCK), new Float32Array(PCM_BLOCK)]
  private filled = 0
  private stopping = false
  private on = true
  private block: { b: number; data: Float32Array | null } = { b: -1, data: null }
  constructor(fake: FakeAudio) {
    super(fake, fake.next())
    fake.log(['audioNew', this.name, 'worklet', { processor: 'latch-pcm-tap' }])
    this.frame = Math.floor((fake.time * SAMPLE_RATE) / QUANTUM) * QUANTUM
    this.port = {
      onmessage: null,
      postMessage: (msg: unknown) => {
        fake.log(['audioPost', this.name, msg])
        if (msg !== 'stop') throw new Error(`fakeAudio: a PCM tap was posted ${String(msg)}`)
        this.stopping = true
      },
    }
  }
  private post(data: Float32Array[]): void {
    this.fake.event({ workletPost: [this.name, data] })
    this.port.onmessage?.({ data })
  }
  /** Frame `i`'s sample: its tap block's (`FakeAudio.block`), or silence. */
  private sample(i: number): number {
    const b = Math.floor(i / TAP_BLOCK)
    if (this.block.b !== b) this.block = { b, data: this.fake.block(this.name, b) }
    return this.block.data ? this.block.data[i - b * TAP_BLOCK] : 0
  }
  /** The clock now at `t`: a stop taken (the part filled posted), else each quantum finished since. */
  advance(t: number): void {
    if (!this.on) return
    if (this.stopping) {
      if (this.filled) this.post(this.fill.map((c) => c.slice(0, this.filled)))
      this.filled = 0
      this.on = false
      return
    }
    const due = Math.floor((t * SAMPLE_RATE) / QUANTUM) * QUANTUM
    for (; this.frame < due; this.frame++) {
      const v = this.sample(this.frame)
      this.fill[0][this.filled] = v
      this.fill[1][this.filled] = v
      if (++this.filled === PCM_BLOCK) {
        this.post(this.fill.map((c) => c.slice()))
        this.filled = 0
      }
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
    for (const pump of [...this.pumps]) pump.advance(t)
    for (const player of [...this.players]) player.advance(t)
  }
  /** `Tone.now()`: the clock plus Tone's lookahead. */
  now(): number {
    return this.clock + LOOK_AHEAD
  }
  private clock = 0
  private taps = new Set<TapNode | LooperNode | AudioCodeNode | PcmTapNode>()
  /** Tone Players made and not disposed: their sources end as the clock moves on. */
  readonly players = new Set<{ advance(t: number): void }>()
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
  /** AudioBufferService's capture contexts made in the case, their streams joined, and how the next goes. */
  private captures = 0
  readonly pumps = new Set<CapturePump>()
  captureRefusal: string | null = null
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
        // Tone's own checks of the source (core/context/ToneAudioNode.ts): a value wired into an
        // audio input isn't a node, and has no `numberOfOutputs`.
        if (from === undefined) throw new Error('Cannot connect from undefined node')
        if (!(from instanceof Node || from instanceof FakeParam)) throw new Error('Cannot connect from node with no outputs')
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
                  : processor === 'latch-pcm-tap'
                    ? new PcmTapNode(this)
                    : null
          if (!node) throw new Error(`fakeAudio: no worklet ${processor}`)
          this.taps.add(node)
          return node
        },
      }),
      start: async () => {},
      now: () => this.now(),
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
        // Tone's UserMedia keeps the stream it opened (`_stream`), which AudioBufferService takes.
        ;(mic as unknown as { _stream: MediaStream })._stream = fakeStream(mic.name)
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
  read(name: string, n: number, mode: 'db' | 'wave' | 'gain' | 'level' | 'byte' = 'db'): number[] {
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
    return bytes.map((b) => (mode === 'byte' ? b : mode === 'wave' ? b / 128 - 1 : mode === 'gain' || mode === 'level' ? b / 256 : b === 0 ? -Infinity : b / 2 - 120))
  }

  /**
   * Block `b` of what feeds tap `name` (1024 samples from sample 1024·b): none when nothing does,
   * else its sources summed in name order, a `silence…` one nothing, a `saw:` one its sawtooths,
   * any other noise seeded by the source and the block (8-bit, as a waveform reads it).
   */
  block(name: string, b: number): Float32Array | null {
    return this.blockFrom([...(this.feeds.get(name) ?? [])], b)
  }

  /** Block `b` of what `feeds` play (see `block`): none when nothing does. */
  private blockFrom(feeds: string[], b: number): Float32Array | null {
    feeds.sort()
    if (!feeds.length) return null
    const sum = new Array<number>(TAP_BLOCK).fill(0)
    for (const f of feeds) {
      if (f.startsWith('silence')) continue
      if (f.startsWith('talk:')) {
        // `talk:<hz>@<from>-<to>,…`: a sawtooth while the clock (at the block's first sample) is in
        // a span, else quiet: someone speaking now and then on one source.
        const [hz, spans] = f.slice(5).split('@')
        const at = (b * TAP_BLOCK) / SAMPLE_RATE
        if (!spans.split(',').some((span) => { const [from, to] = span.split('-').map(Number); return at >= from && at < to })) continue
        for (let j = 0; j < TAP_BLOCK; j++) sum[j] += saw(`saw:${hz}`, b * TAP_BLOCK + j)
        continue
      }
      const noise = f.startsWith('saw:') ? null : readNoise(`${f}@${b}`, TAP_BLOCK)
      for (let j = 0; j < TAP_BLOCK; j++) sum[j] += noise ? noise[j] / 128 - 1 : saw(f, b * TAP_BLOCK + j)
    }
    return Float32Array.from(sum)
  }

  /** A capture context made: its number, or the story's refusal thrown. */
  captureNew(): number {
    const n = ++this.captures
    this.log(['captureNew', n, this.captureRefusal])
    if (this.captureRefusal !== null) throw new DOMException('The AudioContext was not allowed to start', this.captureRefusal)
    return n
  }

  /**
   * Chunk `c` of stream `node` (2048 frames from frame 2048·c): blocks 2c and 2c + 1 of what feeds
   * it, a `MediaStreamDestination`'s connections or the microphone itself; silence when nothing does.
   */
  captureChunk(node: string, c: number): Float32Array {
    const feeds = node === this.mic?.name ? [node] : [...(this.feeds.get(node) ?? [])]
    const chunk = new Float32Array(CAPTURE_CHUNK)
    for (let k = 0; k < 2; k++) {
      const block = this.blockFrom([...feeds], 2 * c + k)
      if (block) chunk.set(block, k * TAP_BLOCK)
    }
    return chunk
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
    this.players.clear()
    loadingModules.length = 0
    decoding.length = 0
    this.time = 0
    this.sources.clear()
    this.feeds.clear()
    this.reads.clear()
    this.mic = null
    this.micStarted = false
    this.micRefusal = null
    this.captures = 0
    this.pumps.clear()
    this.captureRefusal = null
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
    g.AudioContext = captureContext(this)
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
