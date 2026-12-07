import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { cycleEvents, parsePattern, PatternError, stepEvents, stepsPerCycle, type PatternEvent, type PatternNode } from '@/utils/patternParser'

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

const definition: NodeDefinition = {
  id: 'note-pattern',
  name: 'Note Pattern',
  version: '1.0.0',
  category: 'audio',
  description: 'Plays a melody or rhythm written as text, one step at a time (Tidal-style mini-notation).',
  icon: 'list-music',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'step', type: 'trigger', label: 'Step', description: 'Advance one step (a Metronome\'s Beat, or a Clock)' },
    { id: 'reset', type: 'trigger', label: 'Reset', description: 'Back to the start of the pattern' },
    { id: 'pattern', type: 'string', label: 'Pattern', description: 'Replaces the Pattern text when wired' },
  ],
  outputs: [
    { id: 'note', type: 'number', label: 'Note', description: 'MIDI note of the step (the lowest, for a chord)' },
    { id: 'notes', type: 'array', label: 'Notes (chord)', description: 'Every note starting on this step' },
    { id: 'velocity', type: 'number', label: 'Velocity' },
    { id: 'trigger', type: 'trigger', label: 'Trigger', description: 'Fires on steps that play a note' },
    { id: 'duration', type: 'number', label: 'Duration (steps)', description: 'How many steps the note lasts' },
    { id: 'position', type: 'number', label: 'Step in Cycle', description: '0-based step within the current cycle' },
    { id: 'cycle', type: 'number', label: 'Cycle' },
    { id: 'error', type: 'string', label: 'Error', description: 'What is wrong with the pattern text, with the column (empty when fine)' },
  ],
  controls: [
    { id: 'pattern', type: 'text', label: 'Pattern', default: 'c4 e4 g4 [c5 b4]', description: 'Notes (c4, eb3, f#5 or 60), ~ rest, [ ] group, [a,b] chord, a*2 repeat, a/2 stretch, <a b> alternate, a? sometimes', props: { placeholder: 'c4 e4 g4 [c5 b4]' } },
    { id: 'steps', type: 'number', label: 'Steps per Cycle', default: 0, description: '0 works it out from the pattern so every note lands on a step', props: { min: 0, max: 64, step: 1 } },
    { id: 'velocity', type: 'number', label: 'Velocity', default: 100, props: { min: 0, max: 127, step: 1 } },
    { id: 'chance', type: 'number', label: 'Chance for ?', default: 0.5, description: 'How often a note marked ? plays', props: { min: 0, max: 1, step: 0.01 } },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'text', bind: 'pattern', label: 'Pattern' }] },
      { surfaces: ['panel'], widgets: [{ type: 'number', bind: 'steps', label: 'Steps per Cycle' }] },
      { surfaces: ['panel'], inline: true, widgets: [{ type: 'number', bind: 'velocity', label: 'Velocity' }, { type: 'number', bind: 'chance', label: 'Chance for ?' }] },
      { widgets: [{ type: 'readout', bind: 'error', source: 'output', label: 'Error' }] },
    ],
  },
  tags: ['pattern', 'mini-notation', 'tidal', 'strudel', 'melody', 'sequence', 'live coding', 'notes', 'rhythm', 'step'],
  info: {
    overview:
      'Write a melody as text and it plays one step each time Step fires. Items in a line share a cycle: "c4 e4 g4" is three steps, "[c4 e4] g4" squeezes two notes into the first half, "[c4,e4,g4]" is a chord, "~" a rest, "c4*2" repeats, "c4/2" stretches over two cycles, "<c4 e4>" takes turns each cycle, and "c4?" plays only sometimes. Steps per cycle works itself out so every note lands on a step; wire a Metronome\'s Beat into Step and Note + Trigger into a synth.',
    tips: [
      'A Metronome\'s Beat into Step, Notes and Trigger into Bellows SoundFont, Synth or SFZ Instrument.',
      'Set Steps per cycle to 16 to lock a pattern to sixteenth notes whatever it contains.',
      '<> is the easy way to vary a riff: "c4 e4 <g4 a4 b4>" changes its last note each time round.',
      'A mistake shows on the node with the column where it is.',
    ],
    pairsWith: ['metronome', 'bellows-soundfont', 'sfz-instrument', 'synth', 'scale-quantize'],
  },
}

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

export default defineNode({ definition, executor })
