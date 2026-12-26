/**
 * The worklets the Rust nodes make: LATCH's own, bellows' kernel and its voice. A browser loads a
 * worklet's module before it can make its node, so a node asks if the module is there (`ready`,
 * which loads it) and makes its worklet once it is.
 *
 * bellows' main thread is the core's own, so only its worklets and its WebAssembly are fetched,
 * not bellowsjs.
 */
import * as Tone from 'tone'
import { AUDIO_CODE_WORKLET } from '@/services/audio/audioCode'
import { audioManager } from '@/services/audio/AudioManager'
import { LOOPER_WORKLET } from '@/services/audio/looper'
import { nativeContextOf } from '@/services/audio/native'
import { TAP_BLOCK, TAP_MAX_SECONDS, TAP_WORKLET } from '@/services/audio/tap'
import { audioFailure, loadWorklet, makeWorklet } from '@/services/audio/worklets'
import { PCM_WORKLET } from '@/services/capture/pcmCapture'

const OWN = new Map([TAP_WORKLET, LOOPER_WORKLET, AUDIO_CODE_WORKLET, PCM_WORKLET].map((w) => [w.processor, w]))
/** bellows' kernel, and its voice (an engine in the kernel, and the probe that watches it sing). */
const KERNEL = 'bellows-kernel'
const VOICE = 'bellows-voice'
const PROBE = 'bellows-voice-probe'
/** How long a failure is told before asking tries again. */
const RETRY_MS = 2000

type Module = 'loading' | 'ready' | { failed: string }

interface KernelOptions {
  numberOfInputs: number
  numberOfOutputs: number
  outputs: number
  inputs: number
}

/** The browser's context under Tone's, where bellows' worklets run: they are native nodes, not Tone's. */
export function nativeContext(): AudioContext {
  const ctx = nativeContextOf(Tone.getContext().rawContext)
  if (!ctx) throw new Error('bellows: could not recover native AudioContext from Tone wrapper')
  return ctx
}

/** bellows' DSP, compiled; undefined where it can't be (its worklet then plays its own JavaScript). */
async function kernelWasm(): Promise<WebAssembly.Module | undefined> {
  try {
    const { default: wasm } = (await import('bellowsjs/bellows.wasm?url')) as { default: string | WebAssembly.Module }
    return typeof wasm === 'string' ? await WebAssembly.compileStreaming(fetch(wasm)) : wasm
  } catch (e) {
    console.warn('[bellows] its WebAssembly would not load, so it plays in JavaScript:', e)
    return undefined
  }
}

export class Worklets {
  private readonly modules = new Map<string, Module>()
  private wasm: WebAssembly.Module | undefined
  private readonly posted = new WeakMap<AudioWorkletNode, unknown[]>()

  /** Whether module `name` is loaded, or why it couldn't be. Asking loads it. */
  ready(name: string): boolean | string {
    const module = this.modules.get(name)
    if (!module) void this.load(name)
    return typeof module === 'object' ? module.failed : module === 'ready'
  }

  async load(name: string): Promise<void> {
    this.modules.set(name, 'loading')
    try {
      await this.fetch(name)
      this.modules.set(name, 'ready')
    } catch (e) {
      console.warn(`[audio] ${name} would not load:`, e)
      this.modules.set(name, { failed: audioFailure(e) })
      setTimeout(() => this.modules.delete(name), RETRY_MS)
    }
  }

  private async fetch(name: string): Promise<void> {
    const own = OWN.get(name)
    if (own) return loadWorklet(Tone.getContext(), own)
    await audioManager.initialize()
    const { audioWorklet } = nativeContext()
    if (name === KERNEL) {
      const [worklet, wasm] = await Promise.all([import('bellowsjs/worklet.js?url'), kernelWasm()])
      await audioWorklet.addModule(worklet.default)
      this.wasm = wasm
    } else if (name === VOICE) await audioWorklet.addModule((await import('bellows-voice/worklet.js?url')).default)
    else throw new Error(`no worklet ${name}`)
  }

  /** bellows' kernel. Where its WebAssembly won't start, the same kernel in JavaScript. */
  kernel({ outputs, inputs, numberOfInputs, numberOfOutputs }: KernelOptions): AudioWorkletNode {
    const make = (processorOptions: Record<string, unknown>) =>
      new AudioWorkletNode(nativeContext(), KERNEL, { numberOfInputs, numberOfOutputs, outputChannelCount: new Array(numberOfOutputs).fill(2), processorOptions })
    let node: AudioWorkletNode
    try {
      node = make({ outputs, inputs, wasm: this.wasm })
    } catch (e) {
      if (!this.wasm) throw e
      node = make({ outputs, inputs })
    }
    node.port.onmessage = ({ data }: MessageEvent<{ type?: string; message?: string; kernelFallback?: boolean }>) => {
      if (data.type === 'error') (data.kernelFallback ? console.warn : console.error)('[bellows] kernel:', data.message)
    }
    return node
  }

  /** A worklet of LATCH's, or bellows-voice's probe. What it posts back is kept until it's asked for. */
  make({ processor, ...options }: { processor: string }): AudioWorkletNode {
    const own = OWN.get(processor)
    if (!own && processor !== PROBE) throw new Error(`no worklet ${processor}`)
    const node = own
      ? makeWorklet(Tone.getContext(), own, options)
      : new AudioWorkletNode(nativeContext(), PROBE, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: options })
    // A tap goes on posting while nobody asks (the editor hidden, the engine paused): the oldest go.
    const most = processor === TAP_WORKLET.processor ? Math.ceil((TAP_MAX_SECONDS * Tone.getContext().sampleRate) / TAP_BLOCK) : Infinity
    const posted: unknown[] = []
    this.posted.set(node, posted)
    node.port.onmessage = ({ data }: MessageEvent<unknown>) => {
      // The probe's frames cross as plain numbers.
      posted.push(data instanceof Float64Array ? Array.from(data) : data)
      if (posted.length > most) posted.shift()
    }
    return node
  }

  /** What `node` posted since it was last asked, in order. */
  received(node: AudioWorkletNode): unknown[] {
    return this.posted.get(node)?.splice(0) ?? []
  }

  /** Stop: what failed may be tried again on the next Play. */
  stop(): void {
    for (const [name, module] of this.modules) if (typeof module === 'object') this.modules.delete(name)
  }
}
