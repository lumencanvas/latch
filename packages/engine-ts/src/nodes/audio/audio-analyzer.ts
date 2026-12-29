import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import * as Tone from 'tone'
import { defineNodeState } from '@/engine/nodeState'
import { audioNodes, getOrCreateNode } from '../../shared/audio/shared'
import declaration from '@/registry/audio/audio-analyzer/node'

/** FFT dB bins → `n` log-spaced bands, 0..1 (−90 dB → 0, −20 dB → 1: the range music actually uses). Pure (tested). */
export function spectrumBands(fft: ArrayLike<number>, n: number): number[] {
  const bins = fft.length
  const out: number[] = []
  if (bins < 2) return out
  for (let b = 0; b < n; b++) {
    const lo = Math.max(1, Math.floor(Math.pow(bins, b / n)))
    const hi = Math.max(lo + 1, Math.floor(Math.pow(bins, (b + 1) / n)))
    let sum = 0, k = 0
    for (let i = lo; i < Math.min(hi, bins); i++) { sum += fft[i]; k++ }
    const db = k ? sum / k : -100
    out.push(Math.max(0, Math.min(1, (db + 90) / 70)))
  }
  return out
}

/** Musical's band edges, Hz: Bass from 20, Mid from 250, High from 4 k to 16 k. */
const MUSIC_EDGES = [20, 250, 4000, 16000] as const

/**
 * The FFT bins of Bass, Mid and High, each [start, end). Musical by frequency (`MUSIC_EDGES`, a
 * bin per band at least, the 0 Hz bin left out); Wide the bottom tenth, on to half, and the rest.
 * Pure (tested).
 */
export function bandBins(bins: number, binHz: number, split: 'music' | 'wide'): Array<[number, number]> {
  if (split === 'wide') {
    const tenth = Math.floor(bins * 0.1)
    const half = Math.floor(bins * 0.5)
    return [[0, tenth], [tenth, half], [half, bins]]
  }
  const from = (hz: number) => Math.ceil(hz / binHz) // the first bin at or over hz
  const e0 = Math.max(1, from(MUSIC_EDGES[0]))
  const e1 = Math.max(e0 + 1, from(MUSIC_EDGES[1]))
  const e2 = Math.max(e1 + 1, from(MUSIC_EDGES[2]))
  const e3 = Math.max(e2 + 1, from(MUSIC_EDGES[3]))
  const clip = (i: number) => Math.min(i, bins)
  return [[clip(e0), clip(e1)], [clip(e1), clip(e2)], [clip(e2), clip(e3)]]
}

/** The quietest level the follower tracks, dB (the meter reads −Infinity in silence). */
const FLOOR_DB = -100

/**
 * One step of an attack/release envelope follower on a dB level: rises with time constant
 * `attack`, falls with `release` (seconds; 0 jumps straight there). Pure (tested).
 */
export function followLevel(prev: number, target: number, dt: number, attack: number, release: number): number {
  const t = Number.isFinite(target) ? Math.max(FLOOR_DB, target) : FLOOR_DB
  const tau = t > prev ? attack : release
  if (!(tau > 0) || !Number.isFinite(prev)) return t
  return prev + (t - prev) * (1 - Math.exp(-Math.max(0, dt) / tau))
}

/** Per node: the follower's last level and when it was taken. */
const envelopeState = defineNodeState<{ level: number; at: number }>({ label: 'audio-analyzer-envelope' })

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const audio = ctx.inputs.get('audio') as Tone.ToneAudioNode | null
  // 1 would freeze the analyser at its first frame forever: cap it (flows saved with 1 included).
  const rawSmoothing = Number(ctx.controls.get('smoothing') ?? 0.8)
  const smoothing = Number.isFinite(rawSmoothing) ? Math.min(0.99, Math.max(0, rawSmoothing)) : 0.8

  if (!audio) {
    const outputs = new Map<string, unknown>()
    outputs.set('level', -Infinity)
    outputs.set('bass', 0)
    outputs.set('mid', 0)
    outputs.set('high', 0)
    outputs.set('spectrum', [])
    return outputs
  }

  // Get or create FFT analyzer
  const fft = getOrCreateNode(`${ctx.nodeId}_fft`, () => {
    const f = new Tone.FFT(256)
    f.smoothing = smoothing
    return f
  }) as Tone.FFT

  // Smoothing is a control — apply edits after creation too (was only read in the factory).
  if (fft.smoothing !== smoothing) fft.smoothing = smoothing

  // Get or create meter
  const meter = getOrCreateNode(`${ctx.nodeId}_meter`, () => {
    return new Tone.Meter()
  }) as Tone.Meter

  // Connect input
  const prevInput = audioNodes.get(`${ctx.nodeId}_input`)
  if (prevInput !== audio) {
    if (prevInput) {
      prevInput.disconnect(fft)
      prevInput.disconnect(meter)
    }
    audio.connect(fft)
    audio.connect(meter)
    audioNodes.set(`${ctx.nodeId}_input`, audio)
  }

  // Get FFT data
  const fftData = fft.getValue()

  // Bass, Mid and High: each band's bins averaged, 0 at −100 dB, 1 at 0 dB.
  const binHz = fft.context.sampleRate / (2 * fftData.length)
  const split = ctx.controls.get('bands') === 'wide' ? 'wide' : 'music'
  const [bass, mid, high] = bandBins(fftData.length, binHz, split).map(([start, end]) => {
    let sum = 0
    for (let i = start; i < end; i++) sum += fftData[i] + 100 // Normalize from dB
    return Math.max(0, sum / Math.max(1, end - start) / 100)
  })

  const level = meter.getValue()
  let normalizedLevel = typeof level === 'number' ? level : level[0]
  const attack = Math.max(0, ctx.num('attack', 0))
  const release = Math.max(0, ctx.num('release', 0))
  if (attack > 0 || release > 0) {
    const now = performance.now()
    const env = envelopeState.getOrCreate(ctx.nodeId, () => ({ level: NaN, at: now }))
    env.level = followLevel(env.level, normalizedLevel, (now - env.at) / 1000, attack, release)
    env.at = now
    normalizedLevel = env.level
  }

  const outputs = new Map<string, unknown>()
  outputs.set('level', normalizedLevel)
  outputs.set('bass', bass)
  outputs.set('mid', mid)
  outputs.set('high', high)
  outputs.set('spectrum', spectrumBands(fftData, 32))
  return outputs
}

export default defineNode({ ...declaration, executor })
