import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import type { NamedRng } from 'bellowsjs'
import { defineNodeState } from '@/engine/nodeState'
import { getTheory, getScale } from '../../services/audio/bellowsTheory'
import declaration from '@/registry/timing/melody-walk/node'

interface MelodyWalkState {
  matrix: number[][]
  rng: NamedRng | null
  states: number[]
  gravitySet: Set<number>
  pos: number
  /** False until the first clock edge after start/reset: that edge plays the start note. */
  started: boolean
  note: number
  degree: number
  sig: string
}

// matrix / rng / states are pure JS (no external resources) — dispose is a plain drop.
const walkState = defineNodeState<MelodyWalkState>({ label: 'bellows-melodywalk' })

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const root = (ctx.controls.get('root') as string) ?? 'C'
  const scaleName = (ctx.controls.get('scaleName') as string) ?? 'major'
  const octaveRange = clamp(Math.round((ctx.controls.get('octaveRange') as number) ?? 2), 1, 3)
  const leapChance = (ctx.controls.get('leapChance') as number) ?? 0.25
  const repeatPenalty = (ctx.controls.get('repeatPenalty') as number) ?? 0.5
  const gravity = (ctx.controls.get('gravity') as number) ?? 0.3
  const velCtrl = clamp((ctx.controls.get('velocity') as number) ?? 100, 0, 127)
  const seed = (ctx.controls.get('seed') as number) ?? 0

  const clockEdge = ctx.trig('clock')
  const resetEdge = ctx.trig('reset')

  const state = walkState.getOrCreate(ctx.nodeId, () => ({
    matrix: [], rng: null, states: [], gravitySet: new Set<number>(), pos: 0, started: false, note: 60, degree: 0, sig: '',
  }))

  const outputs = new Map<string, unknown>()
  const theory = getTheory()

  if (!theory) {
    // Theory module still loading — hold a stable note and still pulse on the clock.
    outputs.set('note', state.note)
    outputs.set('trigger', clockEdge ? 1 : 0)
    outputs.set('velocity', velCtrl)
    outputs.set('degree', state.degree)
    return outputs
  }

  const scale = getScale(theory, root, scaleName) // guards unknown name → falls back to major
  const N = scale.length * octaveRange
  const states = state.states.length === N ? state.states : [...Array(N).keys()]

  // Rebuild the transition matrix + rng whenever any generative parameter changes (or on first
  // run). The rng is seeded per-node so the walk is deterministic and replays identically.
  const sig = `${root}|${scaleName}|${octaveRange}|${leapChance}|${repeatPenalty}|${seed}`
  const rebuild = () => {
    state.rng = theory.rng(`${ctx.nodeId}:${seed}`)
    state.matrix = theory.buildStepwiseMatrix(states, state.rng, { leapChance, repeatPenalty })
    state.gravitySet = new Set(states.filter((i) => [0, 2, 4].includes(i % scale.length)))
    state.states = states
    state.pos = 0
    state.started = false
    state.note = clamp(scale.degreeToMidi(0, 4), 0, 127)
    state.degree = 0
  }
  if (state.sig !== sig) {
    rebuild()
    state.sig = sig
  }

  // Reset wins over a coincident clock edge: recreate the rng with the SAME label (identical
  // draws) and rebuild the matrix, then restart at position 0 for a deterministic replay.
  if (resetEdge) {
    rebuild()
  } else if (clockEdge && state.rng && !state.started) {
    // First edge after start/reset PLAYS the start note (the tonic) — same first-edge
    // semantics as the arpeggiator and progression — and only later edges walk.
    state.started = true
  } else if (clockEdge && state.rng) {
    const gravityGain = 1 + gravity * 3
    const next = theory.weightedWalk(state.matrix, state.pos, state.rng, state.gravitySet, gravityGain)
    state.pos = clamp(next, 0, N - 1)
    state.degree = state.pos % scale.length
    state.note = clamp(scale.degreeToMidi(state.pos, 4), 0, 127)
  }

  outputs.set('note', state.note)
  outputs.set('trigger', clockEdge ? 1 : 0)
  outputs.set('velocity', velCtrl)
  outputs.set('degree', state.degree)
  return outputs
}

export default defineNode({ ...declaration, executor })
