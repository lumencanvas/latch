/**
 * Audio analysis on gap-free tap blocks (node parity plan, 3.4), built on bellows' analysers:
 * spectral descriptors + onsets (Audio Features), LUFS (Loudness), and key estimation (Key
 * Detect). Plain classes fed with `push(left, right)`, so they test against generated signals.
 */
import {
  ChromaAnalyzer,
  LoudnessMeter,
  OnsetDetector,
  RealFft,
  hann,
  keyEstimate,
  mfccFromSpectrum,
  spectralCentroid,
  spectralFlatness,
  spectralRolloff,
  zcr,
} from 'bellowsjs'

const toMono = (l: Float32Array, r: Float32Array, out: Float32Array) => {
  for (let i = 0; i < l.length; i++) out[i] = (l[i] + r[i]) * 0.5
  return out
}

export interface FeatureValues {
  /** Spectral centroid, Hz. */
  brightness: number
  /** Spectral flatness, 0 (a tone) to 1 (noise). */
  noisiness: number
  /** 85% spectral rolloff, Hz. */
  rolloff: number
  /** Zero crossings per sample, 0–1. */
  zcr: number
  /** Positive spectral flux, roughly 0–1. */
  onsetStrength: number
  mfcc: number[]
}

/** Descriptors over the latest `frameSize` samples, plus onsets from bellows' OnsetDetector. */
export class FeatureExtractor {
  private readonly ring: Float32Array
  private readonly frame: Float32Array
  private readonly window: Float32Array
  private readonly fft: RealFft
  private readonly re: Float32Array
  private readonly im: Float32Array
  private readonly mag: Float32Array
  private readonly prev: Float32Array
  private readonly onsets: OnsetDetector
  private mono = new Float32Array(0)
  private pos = 0
  private filled = 0
  private fresh = false
  private last: FeatureValues = { brightness: 0, noisiness: 0, rolloff: 0, zcr: 0, onsetStrength: 0, mfcc: [] }

  constructor(
    private readonly sampleRate: number,
    private readonly frameSize = 2048,
  ) {
    this.ring = new Float32Array(frameSize)
    this.frame = new Float32Array(frameSize)
    this.window = hann(frameSize)
    this.fft = new RealFft(frameSize)
    this.re = new Float32Array(frameSize / 2 + 1)
    this.im = new Float32Array(frameSize / 2 + 1)
    this.mag = new Float32Array(frameSize / 2 + 1)
    this.prev = new Float32Array(frameSize / 2 + 1)
    this.onsets = new OnsetDetector(sampleRate)
  }

  push(l: Float32Array, r: Float32Array): void {
    if (this.mono.length !== l.length) this.mono = new Float32Array(l.length)
    const m = toMono(l, r, this.mono)
    this.onsets.push(m, 0, m.length)
    for (let i = 0; i < m.length; i++) {
      this.ring[this.pos] = m[i]
      if (++this.pos === this.frameSize) this.pos = 0
    }
    this.filled = Math.min(this.frameSize, this.filled + m.length)
    this.fresh = true
  }

  /** Onsets (seconds into the stream) since the last call. */
  pollOnsets(): number[] {
    return this.onsets.poll()
  }

  /** The descriptors of the newest frame (recomputed only when new audio arrived). */
  values(): FeatureValues {
    if (!this.fresh || this.filled < this.frameSize) return this.last
    this.fresh = false
    const n = this.frameSize
    for (let i = 0; i < n; i++) this.frame[i] = this.ring[(this.pos + i) % n]
    const raw = zcr(this.frame)
    for (let i = 0; i < n; i++) this.frame[i] *= this.window[i]
    this.fft.forward(this.frame, this.re, this.im)
    let flux = 0
    let total = 0
    for (let k = 0; k < this.mag.length; k++) {
      const m = Math.hypot(this.re[k], this.im[k]) / (n / 4)
      const d = m - this.prev[k]
      if (d > 0) flux += d
      total += m
      this.prev[k] = m
      this.mag[k] = m
    }
    const silent = total < 1e-6
    this.last = {
      brightness: silent ? 0 : spectralCentroid(this.mag, this.sampleRate),
      noisiness: silent ? 0 : spectralFlatness(this.mag),
      rolloff: silent ? 0 : spectralRolloff(this.mag, this.sampleRate, 0.85),
      zcr: raw,
      onsetStrength: Math.min(1, flux / 8),
      mfcc: silent ? [] : Array.from(mfccFromSpectrum(this.mag, this.sampleRate, { coefficients: 13 })),
    }
    return this.last
  }
}

/** LUFS, as `LoudnessMeter` gives it, floored at −70 (its absolute gate) instead of −Infinity. */
export const LUFS_FLOOR = -70
const lufs = (v: number) => (Number.isFinite(v) ? Math.max(LUFS_FLOOR, v) : LUFS_FLOOR)

export class Loudness {
  private meter: LoudnessMeter
  constructor(sampleRate: number) {
    this.meter = new LoudnessMeter(sampleRate, 2)
  }
  push(l: Float32Array, r: Float32Array): void {
    this.meter.push(l, r, 0, l.length)
  }
  values(): { momentary: number; shortTerm: number; integrated: number; truePeak: number } {
    const tp = this.meter.truePeak()
    return {
      momentary: lufs(this.meter.momentary()),
      shortTerm: lufs(this.meter.shortTerm()),
      integrated: lufs(this.meter.integrated()),
      truePeak: tp > 0 ? 20 * Math.log10(tp) : -Infinity,
    }
  }
  reset(): void {
    this.meter.reset()
  }
}

export const KEY_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const

/** Key estimation over chroma averaged across a sliding time window. */
export class KeyDetector {
  private chroma: ChromaAnalyzer
  private readonly avg = new Float32Array(12)
  private weight = 0
  private mono = new Float32Array(0)
  constructor(sampleRate: number) {
    this.chroma = new ChromaAnalyzer(sampleRate)
  }
  push(l: Float32Array, r: Float32Array): void {
    if (this.mono.length !== l.length) this.mono = new Float32Array(l.length)
    const m = toMono(l, r, this.mono)
    this.chroma.push(m, 0, m.length)
  }
  /** Fold in new chroma, forgetting with time constant `windowSeconds` over `dtSeconds` elapsed. */
  update(dtSeconds: number, windowSeconds: number): void {
    const c = this.chroma.poll()
    if (!c) return
    let energy = 0
    for (let i = 0; i < 12; i++) energy += c[i]
    if (!(energy > 1e-9)) return // silence: keep the last estimate
    const keep = windowSeconds > 0 ? Math.exp(-Math.max(0, dtSeconds) / windowSeconds) : 0
    for (let i = 0; i < 12; i++) this.avg[i] = this.avg[i] * keep + c[i] * (1 - keep)
    this.weight = this.weight * keep + (1 - keep)
  }
  values(): { key: string; scale: 'major' | 'minor' | ''; confidence: number; keyNumber: number } {
    if (this.weight < 1e-6) return { key: '', scale: '', confidence: 0, keyNumber: -1 }
    const k = keyEstimate(this.avg)
    return { key: KEY_NAMES[k.key] ?? '', scale: k.mode, confidence: Math.max(0, Math.min(1, k.confidence)), keyNumber: k.key }
  }
  reset(): void {
    this.chroma.reset()
    this.avg.fill(0)
    this.weight = 0
  }
}
