/**
 * LATCH's sound for the Rust nodes: they make, wire and set Tone's nodes and the browser's own by
 * the calls the TypeScript nodes make, and hand each other the nodes themselves.
 */
import * as Tone from 'tone'
import { audioManager } from '@/services/audio/AudioManager'
import { microphones } from '@/services/audio/microphones'
import { connectAudio, disconnectAudio } from '@/services/audio/native'
import { registerVoiceOutput } from '@/services/audio/voiceMouths'
import type { ArticulatorFrame } from 'bellows-voice'
import { playedByCore } from '@/services/audio/workstation/playedByCore'
import type { WorkstationConfig } from '@/services/audio/workstation/workstationManager'
import { Tickets } from './tickets'
import { nativeContext, Worklets } from './worklets'

/** A node of the graph: Tone's or the browser's, whose parts are looked up by name. */
type AudioThing = AudioNode & Record<string, unknown>

interface Samples {
  data: Float32Array
  /** Samples a channel, one channel after another in `data`. */
  stride: number
  count: number
  sampleRate: number
}

/** A microphone, or the name of why there's none. */
type MicAnswer = { mic: Tone.UserMedia } | { failed: string }

type Decoded = { channels: Float32Array[]; sampleRate: number } | { failed: string }

const raw = (): AudioContext => Tone.getContext().rawContext as unknown as AudioContext

/** What makes a node of each kind, from what its Rust node gives. */
const MAKE: Record<string, (arg: never) => unknown> = {
  Gain: (gain: number) => new Tone.Gain(gain),
  Signal: (value: number) => new Tone.Signal(value),
  FFT: (size: number) => new Tone.FFT(size as 1024),
  Waveform: (size: number) => new Tone.Waveform(size as 1024),
  Meter: (options: object | null) => new Tone.Meter(options ?? undefined),
  Follower: (smoothing: number) => new Tone.Follower(smoothing),
  WaveShaper: (curve: Float32Array) => new Tone.WaveShaper((_x, i) => curve[i as number], curve.length),
  FeedbackDelay: (options: object) => new Tone.FeedbackDelay(options),
  Reverb: (options: object) => new Tone.Reverb(options),
  Noise: (type: 'white') => new Tone.Noise(type),
  Panner3D: (options: object) => new Tone.Panner3D(options),
  PanVol: ([pan, volume]: [number, number]) => new Tone.PanVol(pan, volume),
  Filter: (options: object) => new Tone.Filter(options),
  Oscillator: (options: object) => new Tone.Oscillator(options),
  Distortion: (options: object | number) => new Tone.Distortion(options as number),
  BitCrusher: (options: object) => new Tone.BitCrusher(options as { bits: number }),
  Compressor: (options: object) => new Tone.Compressor(options),
  AmplitudeEnvelope: (options: object) => new Tone.AmplitudeEnvelope(options),
  // The node fetches and starts its file itself, so that isn't Tone's to do as well.
  Player: ({ url: _url, autostart: _autostart, ...options }: Record<string, unknown>) => new Tone.Player(options),
  PeriodicWave: ({ real, imag }: { real: Float32Array<ArrayBuffer>; imag: Float32Array<ArrayBuffer> }) => raw().createPeriodicWave(real, imag),
  MediaElementSource: (element: HTMLMediaElement) => raw().createMediaElementSource(element),
  /** A stream, or what a `<video>` plays of one (a shared screen's). */
  MediaStreamSource: (from: MediaStream | HTMLVideoElement) => raw().createMediaStreamSource('srcObject' in from ? (from.srcObject as MediaStream) : from),
  MediaStreamDestination: () => raw().createMediaStreamDestination(),
  gain: () => nativeContext().createGain(),
  analyser: () => nativeContext().createAnalyser(),
}

/** Tone's player shares the samples it's given and turns them round itself while Reverse is on. */
function setBuffer(player: Tone.Player, { data, stride, count, sampleRate }: Samples): void {
  const buffer = raw().createBuffer(count, stride, sampleRate)
  for (let c = 0; c < count; c++) {
    const channel = data.slice(c * stride, (c + 1) * stride)
    buffer.copyToChannel(player.reverse ? channel.reverse() : channel, c)
  }
  player.buffer = new Tone.ToneAudioBuffer(buffer)
}

/** What sets a part that isn't a param or a property. */
const SET: Record<string, (node: never, value: never) => void> = {
  buffer: setBuffer,
  curve: (shaper: Tone.WaveShaper, curve: Float32Array) => void shaper.setMap((_x, i) => curve[i as number], curve.length),
  // Tone makes its raw oscillator as it starts; it has no way of its own to take a wave.
  periodicWave: (oscillator: { _oscillator?: OscillatorNode }, wave: PeriodicWave) => oscillator._oscillator?.setPeriodicWave(wave),
}

/** The singers' pronouncing dictionary (570 KB to fetch), until the core has taken it: it asks once. */
let dictionary: string | false | null | undefined

async function loadDictionary(): Promise<void> {
  dictionary = null
  try {
    const { cmudict } = await import('bellows-voice/dict')
    dictionary = [...cmudict()].map(([word, phones]) => `${word}\t${phones}`).join('\n')
  } catch (e) {
    console.warn('[bellows-voice] pronouncing dictionary failed to load; using letter-to-sound rules:', e)
    dictionary = false
  }
}

export class AudioHost {
  readonly worklets = new Worklets()
  /** The nodes the core made that are in the graph: one that only its name holds could be collected. */
  private readonly live = new Set<unknown>()
  private readonly made = new WeakSet<object>()
  private readonly decodes = new Tickets<Decoded>()
  private readonly mics = new Tickets<MicAnswer>()

  /** The dictionary as lines of `word⇥phones`: null while it loads, false when it can't. */
  dictionary(): string | false | null {
    if (dictionary === undefined) void loadDictionary()
    const answer = dictionary ?? null
    if (typeof answer === 'string') dictionary = undefined
    return answer
  }

  // The graph.

  create(kind: string, arg: unknown): unknown {
    const node = this.node(kind, arg) as AudioThing
    if (typeof node.connect === 'function') {
      this.made.add(node)
      this.live.add(node)
    }
    return node
  }

  private node(kind: string, arg: unknown): unknown {
    if (kind === 'worklet') return this.worklets.make(arg as { processor: string })
    if (kind === 'kernel') return this.worklets.kernel(arg as Parameters<Worklets['kernel']>[0])
    return MAKE[kind](arg as never)
  }

  master(): Tone.Gain {
    return audioManager.getMasterOutput()
  }

  connect(from: AudioThing, to: AudioThing | 'destination', output: number, input: number): void {
    if (this.made.has(from)) this.live.add(from)
    if (to !== 'destination') connectAudio(from, to, output, input)
    else if (typeof from.toDestination === 'function') from.toDestination()
    else connectAudio(from, raw().destination, output, input)
  }

  /** `to` null: from everything, as a node that has no `dispose` is let go. What it was wired to may be gone. */
  disconnect(from: AudioThing, to: AudioThing | null): void {
    if (!to) this.live.delete(from)
    try {
      if (to) disconnectAudio(from, to)
      else from.disconnect()
    } catch {
      /* already gone */
    }
  }

  /** A param's value, a worklet's param, or a property. */
  set(node: AudioThing, what: string, value: unknown): void {
    const special = SET[what] as ((node: unknown, value: unknown) => void) | undefined
    if (special) return special(node, value)
    const param = (node.parameters as AudioParamMap | undefined)?.get(what)
    if (param) return void param.setValueAtTime(value as number, Tone.getContext().currentTime)
    const part = node[what]
    if (typeof part === 'object' && part !== null && 'value' in part) part.value = value
    else node[what] = value
  }

  /** A method, an argument of null left to its default (`start(time, offset)`: always now). */
  call(node: AudioThing, method: string, offset: number | null | undefined): void {
    const f = node[method] as (time?: number, offset?: number) => void
    if (offset === undefined) f.call(node)
    else f.call(node, undefined, offset ?? undefined)
  }

  dispose(node: Tone.ToneAudioNode): void {
    this.live.delete(node)
    try {
      node.dispose()
    } catch {
      /* already gone */
    }
  }

  /** What an analysis node reads: `n` values of an FFT, a waveform or an analyser, or one level. */
  read(node: AudioThing, n: number): Float32Array {
    if (typeof node.getValue === 'function') {
      const value = (node as unknown as { getValue(): number | Float32Array }).getValue()
      return typeof value === 'number' ? Float32Array.of(value) : value
    }
    if (typeof node.getFloatTimeDomainData === 'function') {
      const wave = new Float32Array(n)
      ;(node as unknown as AnalyserNode).getFloatTimeDomainData(wave)
      return wave
    }
    return Float32Array.of(('reduction' in node ? node.reduction : node.value) as number)
  }

  readBytes(node: AnalyserNode, n: number): Uint8Array {
    const bytes = new Uint8Array(n)
    node.getByteFrequencyData(bytes)
    return bytes
  }

  // Worklets.

  post(node: AudioWorkletNode, message: unknown): void {
    node.port.postMessage(message)
  }

  // Time, and files.

  time(): number {
    return Tone.getContext().rawContext.currentTime
  }

  /** The time of the sound coming out of the speakers now, as bellows-voice reckons it. */
  heardTime(): number {
    const context = nativeContext()
    const heard = context.getOutputTimestamp?.().contextTime
    return heard ? heard : context.currentTime - (context.outputLatency ?? 0) - (context.baseLatency ?? 0)
  }

  /** The mouth behind a Rust voice's output, for a Lip Sync on the page. */
  voiceMouth(output: object, frame: ArticulatorFrame): void {
    registerVoiceOutput(output, () => frame)
  }

  sampleRate(): number {
    return Tone.getContext().sampleRate
  }

  decode(bytes: Uint8Array<ArrayBuffer>, rate: number): number {
    return this.decodes.start(this.samples(bytes.slice().buffer, rate))
  }

  private async samples(file: ArrayBuffer, rate: number): Promise<Decoded> {
    try {
      const ctx = rate === this.sampleRate() ? raw() : new OfflineAudioContext(1, 1, rate)
      const audio = await ctx.decodeAudioData(file)
      return { channels: Array.from({ length: audio.numberOfChannels }, (_, c) => audio.getChannelData(c)), sampleRate: audio.sampleRate }
    } catch (e) {
      return { failed: e instanceof Error ? e.message : String(e) }
    }
  }

  takeDecoded(ticket: number): Decoded | undefined {
    return this.decodes.take(ticket)
  }

  // The microphones: the app's own, one a device (services/audio/microphones.ts).

  micOpen(device: string): number {
    const failed = (e: unknown): MicAnswer => ({ failed: e instanceof Error ? e.name : String(e) })
    return this.mics.start(microphones.open(device).then((mic): MicAnswer => ({ mic }), failed))
  }

  micClose(device: string): void {
    microphones.close(device)
  }

  takeMic(ticket: number): MicAnswer | undefined {
    return this.mics.take(ticket)
  }

  /** What Workstation `node` plays now, for its Export WAV button. */
  workstationPlays(node: string, config: WorkstationConfig): void {
    playedByCore.set(node, config)
  }

  /** Stop: the core's nodes have let go of theirs. */
  stop(): void {
    this.live.clear()
    this.worklets.stop()
  }
}
