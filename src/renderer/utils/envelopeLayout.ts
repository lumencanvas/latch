/**
 * Where the Envelope Editor draws an ADSR and what a drag means, kept out of the component so it
 * can be tested. Attack, decay and release each get their own share of the width, with time on a
 * log scale inside it: a 10 ms attack and a 2 s one are both visible and both easy to grab, the
 * release is drawn at its length (it used to run to the edge whatever it was), and dragging one
 * stage never rescales the others.
 */
export interface Envelope {
  attack: number
  decay: number
  sustain: number
  release: number
}
export type Stage = keyof Envelope

/** Seconds (sustain: level 0–1). */
export const ENV_LIMITS: Record<Stage, { min: number; max: number }> = {
  attack: { min: 0.001, max: 2 },
  decay: { min: 0.001, max: 2 },
  sustain: { min: 0, max: 1 },
  release: { min: 0.001, max: 5 },
}

/** Shares of the drawing width: attack, decay, the sustain hold, release. */
const SHARE = { attack: 0.25, decay: 0.25, hold: 0.18, release: 0.32 }
/** The shortest time still takes this much of its share, so its handle stays clear of the last. */
const MIN_FRAC = 0.12

/** A time as the part of its share it fills (log scale). */
export function timeToFrac(t: number, stage: Exclude<Stage, 'sustain'>): number {
  const { min, max } = ENV_LIMITS[stage]
  const v = Math.min(max, Math.max(min, t))
  return MIN_FRAC + (1 - MIN_FRAC) * (Math.log(v / min) / Math.log(max / min))
}

/** The inverse: the part of its share a handle sits at, as a time. */
export function fracToTime(f: number, stage: Exclude<Stage, 'sustain'>): number {
  const { min, max } = ENV_LIMITS[stage]
  const k = (Math.min(1, Math.max(MIN_FRAC, f)) - MIN_FRAC) / (1 - MIN_FRAC)
  return min * Math.pow(max / min, k)
}

export interface Pt { x: number; y: number }
export interface EnvelopeLayout {
  start: Pt
  attack: Pt
  decay: Pt
  sustain: Pt
  release: Pt
  top: number
  bottom: number
  /** Width of the drawing area, inside the padding. */
  inner: number
  pad: number
}

export function envelopeLayout(env: Envelope, width: number, height: number, pad = 12): EnvelopeLayout {
  const inner = Math.max(1, width - pad * 2)
  const top = pad
  const bottom = height - pad
  const sy = top + (1 - Math.min(1, Math.max(0, env.sustain))) * (bottom - top)
  const ax = pad + inner * SHARE.attack * timeToFrac(env.attack, 'attack')
  const dx = ax + inner * SHARE.decay * timeToFrac(env.decay, 'decay')
  const hx = dx + inner * SHARE.hold
  const rx = hx + inner * SHARE.release * timeToFrac(env.release, 'release')
  return {
    start: { x: pad, y: bottom },
    attack: { x: ax, y: top },
    decay: { x: dx, y: sy },
    sustain: { x: hx, y: sy },
    release: { x: rx, y: bottom },
    top, bottom, inner, pad,
  }
}

/** The envelope after dragging `stage`'s handle to (x, y) in the drawing. */
export function dragEnvelope(env: Envelope, stage: Stage, x: number, y: number, width: number, height: number, pad = 12): Envelope {
  const L = envelopeLayout(env, width, height, pad)
  const level = 1 - Math.min(1, Math.max(0, (y - L.top) / Math.max(1, L.bottom - L.top)))
  switch (stage) {
    case 'attack':
      return { ...env, attack: fracToTime((x - pad) / (L.inner * SHARE.attack), 'attack') }
    case 'decay':
      // The decay handle is where the fall ends: across is decay time, up and down the sustain level.
      return { ...env, decay: fracToTime((x - L.attack.x) / (L.inner * SHARE.decay), 'decay'), sustain: level }
    case 'sustain':
      return { ...env, sustain: level }
    case 'release':
      return { ...env, release: fracToTime((x - L.sustain.x) / (L.inner * SHARE.release), 'release') }
  }
}

/** The handle under (x, y), nearest first, within `reach` pixels; null for none. */
export function hitStage(env: Envelope, x: number, y: number, width: number, height: number, reach = 12, pad = 12): Stage | null {
  const L = envelopeLayout(env, width, height, pad)
  let best: Stage | null = null
  let bestD = reach
  for (const s of ['attack', 'decay', 'sustain', 'release'] as Stage[]) {
    const p = L[s]
    const d = Math.hypot(x - p.x, y - p.y)
    if (d <= bestD) {
      bestD = d
      best = s
    }
  }
  return best
}
