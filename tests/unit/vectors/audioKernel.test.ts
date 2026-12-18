/**
 * bellows' kernel samples, for the native kernel to match (native/crates/latch-audio,
 * docs/agents/plans/N6_AUDIO_2026-12-17.md). Each score is kernel messages posted between blocks,
 * rendered by the app's bellowsjs as the browser renders it: its worklet script, run here with the
 * names an AudioWorkletGlobalScope gives it (as bellowsjs's own renderWorkletInProcess does), on its
 * WebAssembly module (`bellowsjs/bellows.wasm`). Written to `<LATCH_VECTORS>/_audio/<score>.json`
 * (the messages, tagged as the recorders tag values), `<score>.f32` (each block's master left and
 * right, then each direct output's) and `<score>.in.f32` (the direct inputs, when there are any).
 * Only runs with LATCH_VECTORS=<dir>.
 */
import { describe, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { listEffects, listEngines } from 'bellowsjs'
import { encodeValue, VECTOR_FORMAT } from '../../helpers/vectorRecorder'

const dir = process.env.LATCH_VECTORS
const SR = 48000
const N = 128

type Msg = Record<string, unknown>

interface Score {
  name: string
  blocks: number
  /** Direct inputs (input 1 plays the test signal; the rest are unconnected). */
  inputs?: number
  /** Direct outputs beside the master. */
  outputs?: number
  /** Messages posted before a block. */
  steps: Array<[number, Msg[]]>
}

/** Engine time of a frame in a block. */
const at = (block: number, frame = 0) => (block * N + frame) / SR

const NOTE_ON = 0
const NOTE_OFF = 1
const PARAM = 2
const RAMP = 3
const ALL_OFF = 4
const ev = (time: number, kind: number, target: number, a: number, b = 0, c = 0) => ({ time, kind, target, a, b, c })

/** The test signal for direct input 1: a saw, a little noise and a click every 4800 frames. */
function signal(blocks: number): [Float32Array, Float32Array] {
  const l = new Float32Array(blocks * N)
  const r = new Float32Array(blocks * N)
  let seed = 12345
  for (let f = 0; f < l.length; f++) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
    const x = (((f * 110) / SR) % 1) * 0.5 - 0.25 + ((seed >>> 8) / 16777216 - 0.5) * 0.1 + (f % 4800 === 0 ? 0.8 : 0)
    l[f] = x
    r[f] = x * 0.9
  }
  return [l, r]
}

function scores(): Score[] {
  const out: Score[] = []
  for (const e of listEngines()) {
    if (e.id === 'sampler') continue // a bank's engine: the banks score plays it
    const [p0, p1] = e.params
    const intern = [p0, p1].filter(Boolean).map((p, index) => ({ type: 'internParam', name: p.name, index }))
    const mid = (p: { min: number; max: number }) => p.min + (p.max - p.min) * 0.3
    out.push({
      name: `engine-${e.id}`,
      blocks: 220,
      steps: [
        [0, [...intern, { type: 'createChannel', id: 1, engineId: e.id, params: {}, seed: `latch-${e.id}` }, { type: 'events', events: [ev(at(0, 17), NOTE_ON, 1, 1, 220, 0.8), ev(at(3, 5), NOTE_ON, 1, 2, 330, 0.5)] }]],
        [40, [{ type: 'events', events: [...(p0 ? [ev(at(40, 3), PARAM, 1, 0, mid(p0))] : []), ...(p1 ? [ev(at(40, 9), RAMP, 1, 1, mid(p1), 0.05)] : [])] }]],
        [80, [{ type: 'events', events: [ev(at(80, 64), NOTE_OFF, 1, 1)] }]],
        [120, [{ type: 'events', events: [ev(at(120, 1), NOTE_OFF, 1, 2), ev(at(130, 0), NOTE_ON, 1, 3, 440, 1)] }]],
        [160, [{ type: 'events', events: [ev(at(160, 100), ALL_OFF, 1, 0)] }]],
      ],
    })
  }
  for (const fx of listEffects()) {
    const [p0] = fx.params
    out.push({
      name: `effect-${fx.id}`,
      blocks: 200,
      inputs: 1,
      steps: [
        [0, [{ type: 'createInputChannel', id: 5, input: 1 }, { type: 'channelFx', id: 5, chain: [{ effectId: fx.id, params: {} }] }]],
        ...(p0 ? ([[60, [{ type: 'fxParam', channelId: 5, fxIndex: 0, name: p0.name, value: p0.min + (p0.max - p0.min) * 0.7 }]]] as Array<[number, Msg[]]>) : []),
        [140, [{ type: 'fxParam', channelId: 5, fxIndex: 0, name: p0?.name ?? 'mix', value: NaN }]],
      ],
    })
  }
  out.push({
    name: 'mix-buses',
    blocks: 260,
    steps: [
      [0, [
        { type: 'internParam', name: 'cutoff', index: 0 },
        { type: 'createChannel', id: 1, engineId: 'va', params: { cutoff: 2400, resonance: 0.4 }, seed: 'latch-buses' },
        // Capacities below what's asked (the create-time aux), and a param made NaN (set again after building).
        { type: 'createBus', id: 100, chain: [{ effectId: 'fdn', params: { size: 2.5, decay: 3, maxSize: 1.2 } }], returnLevel: 0.9 },
        { type: 'createBus', id: 101, chain: [{ effectId: 'delay', params: { timeL: 0.1, timeR: 0.15, maxSeconds: 0.05 } }, { effectId: 'chorus', params: { rate: NaN, depth: 0.8 } }], returnLevel: 0.5 },
        { type: 'send', channelId: 1, busId: 100, level: 0.5 },
        { type: 'send', channelId: 1, busId: 101, level: 0.3 },
        { type: 'masterFx', chain: [{ effectId: 'compressor', params: { threshold: -24 } }, { effectId: 'limiter' }] },
        { type: 'masterGain', gain: 0.7 },
        { type: 'events', events: [ev(at(0, 1), NOTE_ON, 1, 1, 110, 0.9), ev(at(0, 1), NOTE_ON, 1, 2, 164.81, 0.7)] },
      ]],
      [30, [{ type: 'channelPan', id: 1, pan: -0.5 }, { type: 'busFxParam', busId: 100, fxIndex: 0, name: 'damp', value: 2000 }, { type: 'masterFxParam', fxIndex: 1, name: 'ceiling', value: -6 }]],
      [60, [{ type: 'channelPan', id: 1, pan: 2 }, { type: 'channelGain', id: 1, gain: 0.3 }, { type: 'send', channelId: 1, busId: 100, level: 0.9 }, { type: 'channelParam', id: 1, name: 'cutoff', value: 600 }]],
      [90, [{ type: 'events', events: [ev(at(90), RAMP, 1, 0, 8000, 0.2)] }, { type: 'channelPan', id: 1, pan: NaN }]],
      [100, [{ type: 'channelParam', id: 1, name: 'cutoff', value: 900 }, { type: 'events', events: [ev(at(100, 3), NOTE_OFF, 1, 1), ev(at(100, 3), NOTE_OFF, 1, 2)] }]],
      [140, [{ type: 'createBus', id: 100, chain: [{ effectId: 'plate' }], returnLevel: 1 }, { type: 'events', events: [ev(at(140, 9), NOTE_ON, 1, 4, 220, 1)] }]],
      [200, [{ type: 'masterFx', chain: [] }, { type: 'masterGain', gain: 1.2 }]],
    ],
  })
  out.push({
    name: 'mix-direct',
    blocks: 160,
    inputs: 2,
    outputs: 3,
    steps: [
      [0, [
        { type: 'createChannel', id: 1, engineId: 'pluck', params: {}, seed: 'latch-direct-1' },
        { type: 'createChannel', id: 2, engineId: 'fm', params: {}, seed: 'latch-direct-2' },
        { type: 'createChannel', id: 3, engineId: 'kick', params: {}, seed: 'latch-direct-3' },
        { type: 'createInputChannel', id: 5, input: 1 },
        { type: 'createInputChannel', id: 6, input: 2 },
        { type: 'createInputChannel', id: 7, input: 0 },
        { type: 'channelOutput', id: 1, output: 1 },
        { type: 'channelOutput', id: 2, output: 3 },
        { type: 'channelOutput', id: 3, output: 16 },
        { type: 'channelOutput', id: 5, output: 2.7 },
        { type: 'channelFx', id: 5, chain: [{ effectId: 'eq', params: { b2gain: 9 } }] },
        { type: 'events', events: [ev(at(0, 5), NOTE_ON, 1, 1, 196, 1), ev(at(2, 50), NOTE_ON, 2, 1, 392, 0.6), ev(at(4), NOTE_ON, 3, 1, 50, 1)] },
      ]],
      [50, [{ type: 'channelOutput', id: 1, output: 0 }, { type: 'channelOutput', id: 5, output: -3 }, { type: 'channelOutput', id: 99, output: 1 }]],
      [90, [{ type: 'channelOutput', id: 2, output: NaN }, { type: 'channelGain', id: 5, gain: 0.2 }]],
    ],
  })
  out.push({
    name: 'mix-lifecycle',
    blocks: 200,
    steps: [
      [0, [
        { type: 'createChannel', id: 1, engineId: 'va', params: {}, seed: 'latch-life' },
        { type: 'events', events: [ev(at(0, 2), NOTE_ON, 1, 1, 261.63, 0.8), ev(at(1), NOTE_ON, 99, 1, 440, 1)] },
      ]],
      [30, [{ type: 'createChannel', id: 1, engineId: 'fm', params: { brightness: 1.5 }, seed: 'latch-life-2' }, { type: 'events', events: [ev(at(30, 7), NOTE_ON, 1, 2, 329.63, 0.9)] }]],
      [60, [{ type: 'removeChannel', id: 1 }, { type: 'createChannel', id: 2.5, engineId: 'modal', params: {}, seed: 'latch-life-3' }, { type: 'createChannel', id: -0, engineId: 'hat', params: {}, seed: 'latch-life-4' }]],
      [61, [{ type: 'events', events: [ev(at(61), NOTE_ON, 2.5, 7, 523.25, 1), ev(at(62), NOTE_ON, 0, 1, 1000, 1), ev(at(63), NOTE_ON, 1, 1, 100, 1)] }]],
      [100, [{ type: 'panic' }]],
      [101, [{ type: 'events', events: [ev(at(101, 64), NOTE_ON, 2.5, 8, 440, 0.5)] }, { type: 'channelGain', id: 77, gain: 0.5 }]],
      [140, [{ type: 'removeChannel', id: 2.5 }, { type: 'createChannel', id: 3, engineId: 'nope', params: {}, seed: 'x' }, { type: 'channelFx', id: 0, chain: [{ effectId: 'nope' }] }]],
    ],
  })
  out.push({
    name: 'mix-variants',
    blocks: 160,
    steps: [
      [0, [
        { type: 'createChannel', id: 1, engineId: 'string', params: { polDetune: 2, bow: 0.4 }, seed: 'latch-var-1' },
        { type: 'createChannel', id: 2, engineId: 'va', params: { boundedHighFreq: true, cutoff: 3000, detune: NaN }, seed: 'latch-var-2', polyphony: 3 },
        { type: 'createChannel', id: 3, engineId: 'snare', params: { boundedHighFreq: 1 }, seed: 'latch-var-3', polyphony: 2.9 },
        { type: 'events', events: [ev(at(0, 9), NOTE_ON, 1, 1, 146.83, 0.8), ev(at(1), NOTE_ON, 2, 1, 2000, 1), ev(at(1), NOTE_ON, 2, 2, 3000, 1), ev(at(1), NOTE_ON, 2, 3, 4000, 1), ev(at(1), NOTE_ON, 2, 4, 5000, 1), ev(at(5), NOTE_ON, 3, 1, 200, 1)] },
      ]],
      [80, [{ type: 'events', events: [ev(at(80), NOTE_OFF, 1, 1), ev(at(80), NOTE_OFF, 2, 4)] }]],
    ],
  })
  // Name ids bound late and rebound: an event's param index named after it was queued.
  out.push({
    name: 'mix-names',
    blocks: 120,
    steps: [
      [0, [
        { type: 'createChannel', id: 1, engineId: 'va', params: {}, seed: 'latch-names' },
        { type: 'events', events: [ev(at(0), NOTE_ON, 1, 1, 220, 1), ev(at(10), PARAM, 1, 5, 400), ev(at(20), RAMP, 1, 6, 0.9, 0.1)] },
      ]],
      [5, [{ type: 'internParam', name: 'cutoff', index: 5 }, { type: 'internParam', name: 'resonance', index: 6 }]],
      [30, [{ type: 'internParam', name: 'detune', index: 5 }, { type: 'events', events: [ev(at(31), PARAM, 1, 5, 40), ev(at(32), PARAM, 1, 7, 1)] }, { type: 'channelParam', id: 1, name: 'resonance', value: 0.1 }]],
    ],
  })
  const tone = Float32Array.from({ length: 4800 }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / SR) * 0.5)
  const grain = Float32Array.from({ length: 9600 }, (_, i) => Math.sin((2 * Math.PI * 220 * i) / SR) * Math.sin((Math.PI * i) / 9600))
  out.push({
    name: 'mix-banks',
    blocks: 200,
    steps: [
      [0, [
        { type: 'registerBank', bankId: 'tone', zones: [{ data: tone, sampleRate: SR, rootKey: 69, keyLo: 0, keyHi: 127, velLo: 0, velHi: 127, loopStart: 480, loopEnd: 4320, loopMode: 'loop', gainDb: -3, env: { attack: 0.01, hold: 0, decay: 0.2, sustain: 0.7, release: 0.3 } }] },
        { type: 'createChannel', id: 1, engineId: 'sampler:tone', params: {}, seed: 'latch-bank' },
        { type: 'registerGrain', bankId: 'g', data: grain, sampleRate: SR },
        { type: 'createChannel', id: 2, engineId: 'granular:g', params: { density: 40 }, seed: 'latch-grain' },
        { type: 'createChannel', id: 3, engineId: 'granular', params: {}, seed: 'latch-grain-plain' },
        { type: 'events', events: [ev(at(0, 3), NOTE_ON, 1, 1, 523.25, 0.9), ev(at(1), NOTE_ON, 2, 1, 220, 1), ev(at(2), NOTE_ON, 3, 1, 330, 1)] },
      ]],
      [100, [
        { type: 'registerBank', bankId: 'tone', zones: [{ data: grain, dataR: tone, sampleRate: 24000, rootKey: 60, keyLo: 0, keyHi: 127, velLo: 0, velHi: 127, loopMode: 'none' }] },
        { type: 'createChannel', id: 4, engineId: 'sampler:tone', params: {}, seed: 'latch-bank-2' },
        { type: 'events', events: [ev(at(100), NOTE_OFF, 1, 1), ev(at(101), NOTE_ON, 4, 1, 261.63, 1), ev(at(102), NOTE_ON, 1, 2, 261.63, 1)] },
      ]],
    ],
  })
  return out
}

interface Processor {
  port: { onmessage: ((e: { data: unknown }) => void) | null }
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean
}
type ProcessorCtor = new (options: { processorOptions: Record<string, unknown> }) => Processor

describe.skipIf(!dir)('bellows kernel samples', () => {
  it('renders each score through the app’s WebAssembly kernel', () => {
    const out = path.join(dir!, '_audio')
    fs.rmSync(out, { recursive: true, force: true })
    fs.mkdirSync(out, { recursive: true })
    const pkg = path.resolve('node_modules/bellowsjs/dist')
    const wasm = new WebAssembly.Module(fs.readFileSync(path.join(pkg, 'bellows.wasm')))
    const g = globalThis as Record<string, unknown>
    const names = ['sampleRate', 'currentFrame', 'AudioWorkletProcessor', 'registerProcessor']
    const saved = names.map((n) => [n, Object.getOwnPropertyDescriptor(g, n)] as const)
    let frame = 0
    let replies: unknown[] = []
    let Ctor: ProcessorCtor | null = null
    try {
      Object.defineProperty(g, 'sampleRate', { get: () => SR, configurable: true })
      Object.defineProperty(g, 'currentFrame', { get: () => frame, configurable: true })
      Object.defineProperty(g, 'AudioWorkletProcessor', {
        value: class {
          port = { onmessage: null, postMessage: (m: unknown) => replies.push(m) }
        },
        configurable: true,
        writable: true,
      })
      Object.defineProperty(g, 'registerProcessor', {
        value: (name: string, ctor: ProcessorCtor) => {
          if (name === 'bellows-kernel') Ctor = ctor
        },
        configurable: true,
        writable: true,
      })
      new Function(fs.readFileSync(path.join(pkg, 'worklet.js'), 'utf8'))()
      if (!Ctor) throw new Error('the worklet script registered no bellows-kernel processor')
      const Processor: ProcessorCtor = Ctor
      for (const score of scores()) {
        frame = 0
        replies = []
        const inputs = score.inputs ?? 0
        const outputs = score.outputs ?? 0
        const proc = new Processor({ processorOptions: { wasm, meters: false, ...(inputs ? { inputs } : {}), ...(outputs ? { outputs } : {}) } })
        const fallback = replies.find((r) => (r as { kernelFallback?: boolean }).kernelFallback)
        if (fallback) throw new Error(`${score.name}: not the WebAssembly kernel: ${JSON.stringify(fallback)}`)
        const sig = inputs ? signal(score.blocks) : null
        const samples = new Float32Array(score.blocks * N * 2 * (1 + outputs))
        const errors: Array<[number, string]> = []
        const steps = new Map(score.steps)
        for (let b = 0; b < score.blocks; b++) {
          for (const msg of steps.get(b) ?? []) {
            replies = []
            proc.port.onmessage!({ data: msg })
            for (const r of replies) if ((r as { type?: string }).type === 'error') errors.push([b, String((r as { message?: unknown }).message)])
          }
          const ins: Float32Array[][] = Array.from({ length: inputs }, (_, i) => (i === 0 && sig ? [sig[0].subarray(b * N, (b + 1) * N), sig[1].subarray(b * N, (b + 1) * N)] : []))
          const outs: Float32Array[][] = Array.from({ length: 1 + outputs }, () => [new Float32Array(N), new Float32Array(N)])
          frame = b * N
          proc.process(ins, outs)
          outs.forEach((chs, o) => {
            samples.set(chs[0], (b * (1 + outputs) + o) * 2 * N)
            samples.set(chs[1], ((b * (1 + outputs) + o) * 2 + 1) * N)
          })
        }
        fs.writeFileSync(
          path.join(out, `${score.name}.json`),
          JSON.stringify({
            format: VECTOR_FORMAT,
            sampleRate: SR,
            block: N,
            blocks: score.blocks,
            inputs,
            outputs,
            steps: score.steps.map(([b, msgs]) => [b, msgs.map((m) => encodeValue(m))]),
            errors,
          }),
        )
        fs.writeFileSync(path.join(out, `${score.name}.f32`), Buffer.from(samples.buffer))
        if (sig) {
          const both = new Float32Array(sig[0].length * 2)
          both.set(sig[0])
          both.set(sig[1], sig[0].length)
          fs.writeFileSync(path.join(out, `${score.name}.in.f32`), Buffer.from(both.buffer))
        }
      }
    } finally {
      for (const [n, d] of saved) {
        if (d) Object.defineProperty(g, n, d)
        else delete g[n]
      }
    }
  }, 120_000)
})
