import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getTheory } from '../../services/audio/bellowsTheory'
import declaration from '@/registry/timing/chord/node'

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

// Building a chord + inverting allocates arrays; memoize by the full voicing key so a
// per-frame executor doesn't rebuild the same chord ~60×/sec. Bounded by (roots × types ×
// octaves × inversions).
const chordCache = new Map<string, { notes: number[]; name: string; bass: number }>()

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const rootPcCtrl = (ctx.controls.get('rootPc') as string) ?? 'C'
  const type = (ctx.controls.get('type') as string) ?? 'maj'
  const octave = clamp(Math.round((ctx.controls.get('octave') as number) ?? 4), 1, 7)
  const inversion = clamp(Math.round((ctx.controls.get('inversion') as number) ?? 0), -3, 3)
  const trig = ctx.trig('trigger')

  const outputs = new Map<string, unknown>()
  const theory = getTheory()

  if (!theory) {
    // Theory module still loading — emit a safe, valid empty chord and pass the trigger.
    outputs.set('notes', [])
    outputs.set('root', 60)
    outputs.set('bass', 60)
    outputs.set('name', '')
    outputs.set('trigger', trig ? 1 : 0)
    return outputs
  }

  // Root: a connected MIDI number overrides the control's pitch class.
  const rootInput = ctx.inputs.get('root')
  const rootPcNum =
    typeof rootInput === 'number' && Number.isFinite(rootInput)
      ? theory.pitchClass(Math.round(rootInput))
      : theory.parsePitchClass(rootPcCtrl)

  // Guard unknown chord types (chord() throws downstream) — fall back to a major triad.
  const safeType = theory.CHORD_TYPES[type] ? type : 'maj'

  const key = `${rootPcNum}|${safeType}|${octave}|${inversion}`
  let built = chordCache.get(key)
  if (!built) {
    const chord = theory.chord(rootPcNum, safeType)
    let notes = chord.midi(octave)
    if (inversion !== 0) notes = theory.invert(notes, inversion)
    notes = notes.map((n) => clamp(Math.round(n), 0, 127)).sort((a, b) => a - b)
    built = { notes, name: theory.chordName(chord), bass: notes.length > 0 ? notes[0] : 0 }
    chordCache.set(key, built)
  }

  // Root output = the chord's root pitch as a MIDI note at the chosen octave (clamped).
  const rootMidi = clamp(rootPcNum + (octave + 1) * 12, 0, 127)

  outputs.set('notes', built.notes)
  outputs.set('root', rootMidi)
  outputs.set('bass', built.bass)
  outputs.set('name', built.name)
  outputs.set('trigger', trig ? 1 : 0)
  return outputs
}

export default defineNode({ ...declaration, executor })
