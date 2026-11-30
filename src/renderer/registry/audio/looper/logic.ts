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
