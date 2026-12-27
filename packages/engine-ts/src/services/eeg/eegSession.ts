/**
 * EEG Classify's working state, kept out of the node so it can be tested against the real wasm
 * core: takes recorded per class, windows cut from them, training (with cross-validation that
 * keeps each take in one fold), and live prediction on the newest window.
 */
import type { Band, Biosignal, Classifier, Epoch, ModelJson } from '@hackbuild/biosignal'
import type { EegBlock } from './eegBlock'

export interface EegSessionSettings {
  /** Window length, seconds. */
  windowSec: number
  bands: Band[]
  /** Mains notch, Hz (0 = none). */
  notch: number
}

export interface Take {
  label: number
  /** One array per channel. */
  data: Float32Array[]
}

export interface TrainResult {
  /** Mean cross-validated accuracy (0–1), or null with too few takes to hold any out. */
  accuracy: number | null
  windows: number
}

/** Band sets offered by the node. */
export const BAND_SETS: Record<string, Band[]> = {
  'alpha-beta': [{ lo: 8, hi: 12 }, { lo: 13, hi: 30 }],
  'theta-alpha-beta': [{ lo: 4, hi: 8 }, { lo: 8, hi: 12 }, { lo: 13, hi: 30 }],
  'motor': [{ lo: 8, hi: 12 }, { lo: 12, hi: 16 }, { lo: 16, hi: 24 }, { lo: 24, hi: 30 }],
}

export const MIN_TAKE_SEC = 2

/** The most windows Train uses: past it they are spread out (overlapping windows add little). */
export const MAX_WINDOWS = 400

export class EegSession {
  takes: Take[] = []
  fs = 0
  channels: string[] = []
  private recording: { label: number; need: number; chunks: Float32Array[][]; got: number } | null = null
  private ring: Float32Array[] = []
  private ringFill = 0
  private sinceProba = 0
  private lastProba: number[] | null = null
  classifier: Classifier | null = null

  /** Feed one block. Returns the label of a take that just finished, else null. */
  feed(block: EegBlock, windowSamples: number): number | null {
    if (block.fs !== this.fs || block.channels.join() !== this.channels.join()) this.restart(block)
    const n = block.data[0]?.length ?? 0
    if (n === 0) return null
    this.pushRing(block.data, windowSamples)
    this.sinceProba += n
    const rec = this.recording
    if (!rec) return null
    const room = rec.need - rec.got
    const use = Math.min(room, n)
    rec.chunks.push(block.data.map((d) => d.subarray(0, use)))
    rec.got += use
    if (rec.got < rec.need) return null
    this.takes.push({ label: rec.label, data: concat(rec.chunks, this.channels.length, rec.got) })
    this.recording = null
    return rec.label
  }

  /** A different reader or channel set: what was recorded no longer fits. */
  private restart(block: EegBlock): void {
    const had = this.fs !== 0
    this.fs = block.fs
    this.channels = [...block.channels]
    this.ring = []
    this.ringFill = 0
    this.lastProba = null
    this.recording = null
    if (had) this.takes = []
  }

  private pushRing(data: Float32Array[], windowSamples: number): void {
    if (this.ring.length !== data.length || this.ring[0]?.length !== windowSamples) {
      this.ring = data.map(() => new Float32Array(windowSamples))
      this.ringFill = 0
    }
    const n = data[0].length
    for (let c = 0; c < data.length; c++) {
      const r = this.ring[c]
      if (n >= windowSamples) r.set(data[c].subarray(n - windowSamples))
      else { r.copyWithin(0, n); r.set(data[c], windowSamples - n) }
    }
    this.ringFill = Math.min(windowSamples, this.ringFill + n)
  }

  startRecording(label: number, seconds: number): void {
    if (this.fs <= 0) return
    this.recording = { label, need: Math.max(1, Math.round(seconds * this.fs)), chunks: [], got: 0 }
  }

  get recordingLabel(): number | null { return this.recording?.label ?? null }
  /** 0–1 through the take being recorded. */
  get recordingProgress(): number { return this.recording ? this.recording.got / this.recording.need : 0 }

  /** Seconds recorded per label. */
  seconds(label: number): number {
    if (this.fs <= 0) return 0
    return this.takes.filter((t) => t.label === label).reduce((s, t) => s + t.data[0].length, 0) / this.fs
  }

  takeCount(label: number): number { return this.takes.filter((t) => t.label === label).length }

  clear(): void {
    this.takes = []
    this.recording = null
  }

  /**
   * Windows cut from every take, half a window apart (spread further apart past `MAX_WINDOWS`, so
   * Train stays well under a second: it runs in one frame); each take is one trial.
   */
  epochs(windowSamples: number): Epoch[] {
    const total = this.takes.reduce((n, t) => n + Math.max(0, t.data[0].length - windowSamples), 0)
    const step = Math.max(1, Math.floor(windowSamples / 2), Math.ceil(total / MAX_WINDOWS))
    const out: Epoch[] = []
    this.takes.forEach((take, trial) => {
      const len = take.data[0].length
      for (let at = 0; at + windowSamples <= len; at += step) {
        const data = new Float32Array(take.data.length * windowSamples)
        take.data.forEach((ch, c) => data.set(ch.subarray(at, at + windowSamples), c * windowSamples))
        out.push({ data, channels: take.data.length, samples: windowSamples, label: take.label, trial })
      }
    })
    return out
  }

  /** Train on every take; cross-validate first when each class has two takes or more. */
  train(bs: Biosignal, s: EegSessionSettings, classes = 2): TrainResult {
    const windowSamples = Math.round(s.windowSec * this.fs)
    for (let k = 0; k < classes; k++) {
      if (this.takeCount(k) === 0) throw new Error('Record each state at least once first')
    }
    const epochs = this.epochs(windowSamples)
    for (let k = 0; k < classes; k++) {
      if (!epochs.some((e) => e.label === k)) throw new Error(`Takes must be longer than the window (${s.windowSec} s)`)
    }
    let accuracy: number | null = null
    const fewest = Math.min(...Array.from({ length: classes }, (_, k) => this.takeCount(k)))
    if (fewest >= 2) {
      // Folds hold whole takes, dealt round-robin within each class, so every fold has a take of
      // each class and trains on the others. (Plain folds over takes could leave a class out of a
      // fold's training set: two takes of A among six of B scored that fold 0.)
      const folds = Math.min(5, fewest)
      const seen = new Array<number>(classes).fill(0)
      const foldOfTake = this.takes.map((t) => seen[t.label]++ % folds)
      const byFold = epochs.map((e) => ({ ...e, trial: foldOfTake[e.trial] }))
      const acc = bs.crossValidate(byFold, s.bands, this.fs, { classes, folds, seed: 1 }, undefined, s.notch)
      const real = acc.filter((a) => Number.isFinite(a))
      accuracy = real.length ? real.reduce((a, b) => a + b, 0) / real.length : null
    }
    const next = bs.train(epochs, s.bands, this.fs, { classes }, undefined, s.notch)
    this.useClassifier(next)
    return { accuracy, windows: epochs.length }
  }

  useClassifier(c: Classifier | null): void {
    if (this.classifier && this.classifier !== c) this.classifier.dispose()
    this.classifier = c
    this.lastProba = null
    this.sinceProba = Number.POSITIVE_INFINITY
  }

  load(bs: Biosignal, json: ModelJson): void {
    this.useClassifier(bs.load(json))
  }

  /**
   * Class probabilities on the newest window, recomputed once `hopSamples` new samples have come
   * in (the last result in between). Null until a model and a full window exist, or when the
   * model was trained on another channel count or rate.
   */
  predict(windowSamples: number, hopSamples: number): number[] | null {
    const c = this.classifier
    if (!c || this.ringFill < windowSamples || this.ring.length !== c.channels || c.fs !== this.fs) return null
    if (this.lastProba && this.sinceProba < hopSamples) return this.lastProba
    const data = new Float32Array(this.ring.length * windowSamples)
    this.ring.forEach((r, i) => data.set(r, i * windowSamples))
    this.lastProba = c.proba({ data, channels: this.ring.length, samples: windowSamples, label: 0, trial: 0 })
    this.sinceProba = 0
    return this.lastProba
  }

  dispose(): void {
    this.classifier?.dispose()
    this.classifier = null
    this.takes = []
    this.recording = null
  }
}

function concat(chunks: Float32Array[][], channels: number, total: number): Float32Array[] {
  const out = Array.from({ length: channels }, () => new Float32Array(total))
  let at = 0
  for (const chunk of chunks) {
    for (let c = 0; c < channels; c++) out[c].set(chunk[c], at)
    at += chunk[0].length
  }
  return out
}
