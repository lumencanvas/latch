import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import {
  cycleEvents,
  parsePattern,
  PatternError,
  stepEvents,
  stepsPerCycle,
  type PatternEvent,
  type PatternNode,
} from '../../utils/patternParser'
import declaration from '@/registry/audio/note-pattern/node'

interface PatternState {
  text: string | null
  pattern: PatternNode | null
  error: string | null
  autoSteps: number
  /** The next step to play (counts across cycles). */
  step: number
  last: { notes: number[]; duration: number }
  /** The current cycle's events, built once per cycle (not on every step). */
  cycle: { n: number; pattern: PatternNode | null; events: PatternEvent[] }
}

/** Per node: the parsed pattern and where it is. */
export const patternState = defineNodeState<PatternState>({ label: 'note-pattern' })

const executor = (ctx: ExecutionContext) => {
  const s = patternState.getOrCreate(ctx.nodeId, () => ({ text: null, pattern: null, error: null, autoSteps: 1, step: 0, last: { notes: [], duration: 0 }, cycle: { n: -1, pattern: null, events: [] } }))
  const text = ctx.str('pattern', '')
  if (text !== s.text) {
    s.text = text
    try {
      s.pattern = parsePattern(text)
      s.autoSteps = stepsPerCycle(s.pattern)
      s.error = null
    } catch (e) {
      // Keep playing the last good pattern while the text is mid-edit.
      s.error = e instanceof PatternError ? e.message : String(e)
    }
  }
  const fixed = Math.round(ctx.num('steps', 0))
  const steps = fixed > 0 ? Math.min(64, fixed) : s.autoSteps
  if (ctx.trig('reset')) s.step = 0

  let fired = false
  if (ctx.trig('step') && s.pattern) {
    const chance = Math.max(0, Math.min(1, ctx.num('chance', 0.5)))
    const pattern = s.pattern
    const cycleOf = (n: number) => {
      if (s.cycle.n !== n || s.cycle.pattern !== pattern) s.cycle = { n, pattern, events: cycleEvents(pattern, n) }
      return s.cycle.events
    }
    const events = stepEvents(pattern, s.step, steps, cycleOf).filter((e) => !e.maybe || Math.random() < chance)
    if (events.length) {
      s.last = { notes: events.map((e) => e.note), duration: Math.max(...events.map((e) => (e.end - e.start) * steps)) }
      fired = true
    }
    s.step++
  }
  const playing = s.step > 0 ? s.step - 1 : 0
  return new Map<string, unknown>([
    ['note', s.last.notes.length ? Math.min(...s.last.notes) : 0],
    ['notes', s.last.notes],
    ['velocity', Math.max(0, Math.min(127, ctx.num('velocity', 100)))],
    ['trigger', fired ? TRIGGER : 0],
    ['duration', s.last.duration],
    ['position', playing % steps],
    ['cycle', Math.floor(playing / steps)],
    ['error', s.error ?? ''],
  ])
}

export default defineNode({ ...declaration, executor })
