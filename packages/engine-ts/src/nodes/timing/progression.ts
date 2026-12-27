import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { getTheory, getScale } from '../../services/audio/bellowsTheory'
import declaration from '@/registry/timing/progression/node'

interface ProgressionState {
  degrees: number[]
  barIndex: number
  /** False until the first clock edge after start/reset: that edge PLAYS bar 0 instead of skipping it. */
  started: boolean
  resolvedIndex: number
  prevVoicing: number[]
  voicing: number[]
  rootMidi: number
  bass: number
  roman: string
  degree: number
  sig: string
}

// bellows theory/seq objects are pure JS (no external resource) — the store needs no dispose.
const progressionState = defineNodeState<ProgressionState>({ label: 'bellows-progression' })

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const root = (ctx.controls.get('root') as string) ?? 'C'
  const scaleName = (ctx.controls.get('scaleName') as string) ?? 'major'
  const bars = clamp(Math.round(ctx.num('bars', 4)), 2, 16)
  const cadence = (ctx.controls.get('cadence') as boolean) ?? true
  const octave = clamp(Math.round(ctx.num('octave', 4)), 2, 6)
  const voiceLow = clamp(Math.round(ctx.num('voiceLow', 48)), 36, 72)
  const voiceHigh = clamp(Math.round(ctx.num('voiceHigh', 84)), 60, 96)
  const seed = Math.round(ctx.num('seed', 0))

  const clockEdge = ctx.trig('clock')
  const resetEdge = ctx.trig('reset')

  const state = progressionState.getOrCreate(ctx.nodeId, () => ({
    degrees: [], barIndex: 0, started: false, resolvedIndex: -1, prevVoicing: [],
    voicing: [], rootMidi: 60, bass: 60, roman: '', degree: 0, sig: '',
  }))

  const outputs = new Map<string, unknown>()
  const theory = getTheory()

  if (!theory) {
    // Theory module still loading — hold the last resolved chord, still pulse on the clock.
    outputs.set('notes', state.voicing)
    outputs.set('root', state.rootMidi)
    outputs.set('bass', state.bass)
    outputs.set('roman', state.roman)
    outputs.set('degree', state.degree)
    outputs.set('trigger', clockEdge ? 1 : 0)
    return outputs
  }

  // Regenerate the degree plan only when a defining control changes (or on first run).
  const sig = `${root}|${scaleName}|${bars}|${cadence}|${seed}`
  if (state.sig !== sig) {
    state.degrees = theory.buildProgression(theory.rng(`${ctx.nodeId}:${seed}`), bars, { cadence })
    state.barIndex = 0
    state.started = false
    state.resolvedIndex = -1
    state.prevVoicing = []
    state.sig = sig
  }

  const scale = getScale(theory, root, scaleName)

  if (resetEdge) {
    // Reset wins over a coincident clock edge — return to the tonic (bar 0).
    state.barIndex = 0
    state.started = false
    state.resolvedIndex = -1
    state.prevVoicing = []
  } else if (clockEdge && state.degrees.length > 0) {
    // First-edge semantics match the arpeggiator: the FIRST clock after start/reset sounds
    // step 0 (the tonic), each later edge advances. Previously the first edge jumped straight
    // to bar 1, so a trigger-driven Poly Voice never heard the opening tonic.
    if (state.started) state.barIndex = (state.barIndex + 1) % state.degrees.length
    state.started = true
  }

  // Resolve (re-voice) only when the bar actually changed — not every frame.
  if (state.degrees.length > 0 && state.barIndex !== state.resolvedIndex) {
    const triads = theory.diatonicTriads(scale)
    const degree = state.degrees[state.barIndex]
    // Guard: a non-7-degree scale would overrun triads — index modulo its length.
    const cand = triads[degree % triads.length]
    // The control ranges overlap (voiceLow 36–72, voiceHigh 60–96), so a user can set
    // low > high — bellows.voiceLead THROWS ("no voicing fits the range") in that case,
    // which would silently stop all output. Order them before the call.
    const lo = Math.min(voiceLow, voiceHigh)
    const hi = Math.max(voiceLow, voiceHigh)
    const voicing = theory
      .voiceLead(state.prevVoicing, [cand.midi(octave)], { low: lo, high: hi })
      .map((n) => clamp(Math.round(n), 0, 127))
    state.prevVoicing = voicing
    state.voicing = voicing
    state.roman = theory.chordToRoman(cand, scale)
    state.rootMidi = clamp(cand.root + (octave + 1) * 12, 0, 127)
    state.bass = voicing.length > 0 ? voicing[0] : state.rootMidi
    state.degree = degree
    state.resolvedIndex = state.barIndex
  }

  outputs.set('notes', state.voicing)
  outputs.set('root', state.rootMidi)
  outputs.set('bass', state.bass)
  outputs.set('roman', state.roman)
  outputs.set('degree', state.degree)
  outputs.set('trigger', clockEdge ? 1 : 0)
  return outputs
}

export default defineNode({ ...declaration, executor })
