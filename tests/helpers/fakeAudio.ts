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
 * - `['audioSet', name, what, value]`: a param or property written (a Gain's `gain`).
 * - `['audioDispose', name]`.
 * - `['audioRead', name]`: an analysis node read (`getValue()`: an FFT's bins, a meter's level).
 * - `['micClose', name]`, `['micOpen', name, refusal]`: `audioManager`'s microphone (a `UserMedia`,
 *   made as `['audioNew', name, 'UserMedia', null]`) closed, and opened: refused with the error
 *   named, or not (null), as the story set (`{ micRefuse }`; granted unless it says).
 * - `['kernel', message]`: a message posted to bellows' kernel.
 *
 * What a reading reads (`FakeAudio.read`): silence when nothing but story sources named
 * `silence…` feed the node (−Infinity dB, or 0 for a waveform); otherwise noise (`readNoise`),
 * seeded by the node, what feeds it and how many times it has been read, in dB or, for a
 * waveform, as amplitude. The native replay's host reads the same.
 */
import type { NetCall } from './vectorFormat'
import { readNoise } from './fakeGfx'

const HANDLE = Symbol.for('latch.handle')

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
  private v: number
  constructor(
    private owner: Node,
    private what: string,
    value: number,
  ) {
    this.v = value
  }
  get value(): number {
    return this.v
  }
  set value(v: number) {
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
  if (n instanceof Node) return n.name
  throw new Error(`fakeAudio: connected to something that isn't a fake audio node: ${String(n)}`)
}

/** Tone's `Gain`, `Signal`, `FFT` and `Meter` on `fake`: each logged as it's made, named in turn. */
function toneClasses(fake: FakeAudio): { Gain: unknown; Signal: unknown; FFT: unknown; Meter: unknown; Waveform: unknown } {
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
  /** A one-channel meter: its level in dB. */
  class Meter extends ToneNode {
    constructor() {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'Meter', null])
    }
    getValue(): number {
      return fake.read(this.name, 1)[0]
    }
  }
  /** A waveform of `size` samples, −1 to 1. */
  class Waveform extends ToneNode {
    constructor(readonly size = 1024) {
      super(fake, fake.next())
      fake.log(['audioNew', this.name, 'Waveform', size])
    }
    getValue(): Float32Array {
      return Float32Array.from(fake.read(this.name, this.size, true))
    }
  }
  return { Gain, Signal, FFT, Meter, Waveform }
}

/** A running context of `fake`'s: its nodes logged, its clock the fake's. */
function makeContext(fake: FakeAudio): object {
  const ctx = Object.assign(Object.create(FakeBaseAudioContext.prototype), {
    state: 'running',
    sampleRate: fake.sampleRate,
    destination: fake.destination,
    resume: async () => {},
    close: async () => {},
    audioWorklet: { addModule: async () => {} },
    createGain() {
      const n = new FakeAudioNode(fake, fake.next()) as FakeAudioNode & { gain: FakeParam }
      fake.log(['audioNew', n.name, 'gain', 1])
      n.gain = new FakeParam(n, 'gain', 1)
      return n
    },
    createAnalyser() {
      const n = new FakeAudioNode(fake, fake.next())
      fake.log(['audioNew', n.name, 'analyser', null])
      // bellows sets its size and smoothing: properties of a node no LATCH output reads.
      return Object.assign(n, { fftSize: 2048, smoothingTimeConstant: 0.8 })
    },
  })
  Object.defineProperty(ctx, 'currentTime', { get: () => fake.time })
  return ctx
}

/** bellows' `AudioWorkletNode` on `fake`: its options logged as it's made, its port's messages as posted. */
function workletNode(fake: FakeAudio): unknown {
  return class extends FakeAudioNode {
    readonly port: { onmessage: unknown; postMessage(msg: unknown): void }
    constructor(_ctx: unknown, processor: string, options: { numberOfInputs?: number; numberOfOutputs?: number; processorOptions?: Record<string, unknown> }) {
      super(fake, fake.next())
      const p = options.processorOptions ?? {}
      fake.log(['audioNew', this.name, 'kernel', { processor, numberOfInputs: options.numberOfInputs, numberOfOutputs: options.numberOfOutputs, outputs: p.outputs, inputs: p.inputs, wasm: p.wasm instanceof WebAssembly.Module }])
      this.port = {
        onmessage: null,
        postMessage: (msg: unknown) => fake.log(['kernel', msg]),
      }
    }
  }
}

export class FakeAudio {
  private made = 0
  /** The master gain (`audioManager.getMasterOutput()`) and the speakers. */
  master!: ToneNode & { gain: FakeParam }
  destination!: FakeAudioNode
  /** The context's clock: the frame's time. */
  time = 0
  private context!: object
  /** The context's sample rate. */
  readonly sampleRate = 48000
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

  constructor(log: Log) {
    this.log = (call) => {
      this.note(call)
      log(call)
    }
    this.tone = {
      ...toneClasses(this),
      connect: (from: unknown, to: unknown, output = 0, input = 0) => {
        this.log(['audioConnect', nameOf(from), nameOf(to), output, input])
      },
      getContext: () => ({ rawContext: this.context }),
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
   * 0 → −Infinity, b → b/2 − 120: −119.5 to 7.5 dB), or for a waveform b/128 − 1 (silence 0),
   * each exact in a Float32.
   */
  read(name: string, n: number, wave = false): number[] {
    this.log(['audioRead', name])
    const count = (this.reads.get(name) ?? 0) + 1
    this.reads.set(name, count)
    const feeds = [...(this.feeds.get(name) ?? [])].filter((f) => !f.startsWith('silence')).sort()
    if (!feeds.length) return new Array<number>(n).fill(wave ? 0 : -Infinity)
    const bytes = [...readNoise(`${name}<${feeds.join(',')}#${count}`, n)]
    return bytes.map((b) => (wave ? b / 128 - 1 : b === 0 ? -Infinity : b / 2 - 120))
  }

  /** The next node's name. */
  next(): string {
    return `a${++this.made}`
  }

  /** A fresh page's audio: nothing made, the master and speakers there (unlogged), the clock at 0. */
  reset(): void {
    this.made = 0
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
  }
}
