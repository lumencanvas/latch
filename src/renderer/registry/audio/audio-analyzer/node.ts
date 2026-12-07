import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import * as Tone from 'tone'
import { defineNodeState } from '@/engine/nodeState'
import { audioNodes, getOrCreateNode } from '../shared'

const definition: NodeDefinition = {
  id: 'audio-analyzer',
  name: 'Audio Analyzer',
  version: '1.0.0',
  category: 'audio',
  description: 'Analyze audio levels and frequencies',
  icon: 'bar-chart-2',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'audio', type: 'audio', label: 'Audio' }],
  outputs: [
    { id: 'level', type: 'number', label: 'Level' },
    { id: 'bass', type: 'number', label: 'Bass' },
    { id: 'mid', type: 'number', label: 'Mid' },
    { id: 'high', type: 'number', label: 'High' },
    { id: 'spectrum', type: 'data', label: 'Spectrum (32 bands, 0–1)' },
  ],
  controls: [
    {
      id: 'bands',
      type: 'select',
      label: 'Bands',
      // Wide, the split before 1.15, so data and presets saved without Bands keep it; new nodes start Musical (initialData).
      default: 'wide',
      description:
        'Where Bass, Mid and High split. Musical: Bass under 250 Hz (kick, bass line), Mid to 4 kHz (voices, chords), High to 16 kHz (hats, air). Wide: Bass is the bottom tenth of the spectrum (to about 2.4 kHz, so voices and most instruments land in it), Mid to half, High the rest. New Audio Analyzers start on Musical; Wide is how the bands split before 1.15, which flows and presets saved before then keep.',
      props: {
        options: [
          { value: 'music', label: 'Musical: bass to 250 Hz' },
          { value: 'wide', label: 'Wide: bass to 2.4 kHz' },
        ],
      },
    },
    { id: 'smoothing', type: 'number', label: 'Smoothing', default: 0.8, props: { min: 0, max: 0.99, step: 0.01 } },
    { id: 'attack', type: 'number', label: 'Attack (s)', default: 0, description: 'How fast Level rises (an envelope follower; 0 = instantly)', props: { min: 0, max: 5, step: 0.005 } },
    { id: 'release', type: 'number', label: 'Release (s)', default: 0, description: 'How slowly Level falls back (0 = instantly)', props: { min: 0, max: 10, step: 0.01 } },
  ],
  info: {
    overview: 'Splits an incoming audio signal into level, bass, mid, and high frequency bands as numeric outputs. Use it to drive visuals, animations, or any parameter that should react to sound.',
    tips: [
      'Increase smoothing (up to 0.99) for slower, more stable readings; decrease it for snappier response. At 1 the readings would never change, so 0.99 is the limit.',
      'Map the bass output to scale or brightness for kick-driven visual effects (with Bands on Musical, Bass is the kick and the bass line).',
      'Place this after a gain node to control the analysis input level independently of the output volume.',
      'Attack and Release turn Level into an envelope follower: a short attack with a long release gives a level that jumps on hits and decays smoothly.',
    ],
    pairsWith: ['audio-player', 'gain', 'oscillator', 'beat-detect'],
  },
}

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

/**
 * Version 2 (1.15): Bands. Bass used to be the bottom tenth of the spectrum, to about 2.4 kHz; new
 * nodes split it musically. A saved node keeps the split it was tuned with. Bands' default is the
 * old split too, since a preset keeps only what differs from the defaults: one saved before Bands
 * would otherwise recall the new split.
 */
export function migrate(data: Record<string, unknown>, from: number): Record<string, unknown> {
  if (from >= 2 || data.bands !== undefined) return data
  return { ...data, bands: 'wide' }
}

export default defineNode({ definition, executor, version: 2, migrate, initialData: () => ({ bands: 'music' }) })
