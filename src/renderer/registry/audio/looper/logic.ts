/** What each Looper trigger does in each state (node parity plan, 3.2), pure for tests. */
import type { LooperMode } from '@/services/audio/looper'

export type LooperTrigger = 'record' | 'overdub' | 'play' | 'clear'
export type LooperAction = 'record' | 'close' | 'overdub' | 'play' | 'stop' | 'clear' | null

export function nextAction(mode: LooperMode, trigger: LooperTrigger): LooperAction {
  switch (trigger) {
    case 'clear':
      return mode === 'empty' ? null : 'clear'
    case 'record':
      // One button: start the first take, end it, then toggle overdub over the loop.
      if (mode === 'empty') return 'record'
      if (mode === 'recording') return 'close'
      if (mode === 'playing' || mode === 'stopped') return 'overdub'
      return 'play' // overdubbing → back to just playing
    case 'overdub':
      if (mode === 'playing' || mode === 'stopped') return 'overdub'
      if (mode === 'overdubbing') return 'play'
      return mode === 'recording' ? 'close' : null
    case 'play':
      if (mode === 'playing' || mode === 'overdubbing') return 'stop'
      if (mode === 'stopped') return 'play'
      return mode === 'recording' ? 'close' : null
  }
}

/** A bar's length from two Bar triggers `ms` apart; 0 when implausible (under 0.2 s or over 16 s). */
export function barSecondsFrom(ms: number): number {
  const s = ms / 1000
  return s >= 0.2 && s <= 16 ? s : 0
}

/**
 * The bar length measured from a Metronome's Bar triggers. Triggers arrive on frame boundaries,
 * so one interval is off by up to a frame; averaging every interval since the first bar (at this
 * tempo) shrinks that error with each bar, so loops don't drift against the metronome.
 */
export interface BarClock {
  /** Seconds (engine time) of the first bar counted, the latest, and bars since the first. */
  first: number
  last: number
  bars: number
  /** The measured bar length, 0 until two bars have arrived. */
  seconds: number
}

export const newBarClock = (): BarClock => ({ first: -1, last: -1, bars: 0, seconds: 0 })

/** Count a Bar trigger at engine time `now` (seconds). A tempo change starts the average over. */
export function countBar(c: BarClock, now: number): BarClock {
  if (c.last < 0) return { first: now, last: now, bars: 0, seconds: 0 }
  const interval = now - c.last
  if (!barSecondsFrom(interval * 1000)) return { first: now, last: now, bars: 0, seconds: 0 }
  // More than a quarter off the average: the tempo changed (or the metronome restarted).
  if (c.seconds && Math.abs(interval - c.seconds) > c.seconds * 0.25) return { first: c.last, last: now, bars: 1, seconds: interval }
  const bars = c.bars + 1
  return { first: c.first, last: now, bars, seconds: (now - c.first) / bars }
}

/** The bar length to snap to at engine time `now`: 0 when no bar arrived for four bars (unplugged). */
export function barLength(c: BarClock, now: number): number {
  return c.seconds && now - c.last < c.seconds * 4 ? c.seconds : 0
}
