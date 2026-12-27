import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import type { Tuning } from 'bellowsjs'
import { defineNodeState } from '@/engine/nodeState'
import { getTheory } from '../../services/audio/bellowsTheory'
import { currentBellows, kernelGeneration } from '@/registry/audio/bellows-instrument/bellowsManager'
import declaration, { ROOTS } from '@/registry/audio/bellows-tuning/node'

/** 5-limit just intonation, 12 notes per octave from the root (so a keyboard still maps). */
const JI_12 = [1, 16 / 15, 9 / 8, 6 / 5, 5 / 4, 4 / 3, 45 / 32, 3 / 2, 8 / 5, 5 / 3, 9 / 5, 15 / 8]

interface TuningState {
  sig: string
  tuning: Tuning | null
  name: string
  error: string
  /** Kernel generation the tuning was last applied to (-1 = not applied). */
  appliedGen: number
}

const midiHz = (m: number, ref: number) => ref * Math.pow(2, (m - 69) / 12)

const tuningState = defineNodeState<TuningState>({
  label: 'bellows-tuning',
  // Removing the node (or stopping) returns the shared kernel to standard tuning.
  dispose: (st) => {
    const b = currentBellows()
    const theory = getTheory()
    if (st.appliedGen >= 0 && b && theory) { try { b.tuning = theory.Tuning.default12 } catch { /* ignore */ } }
  },
})

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const st = tuningState.getOrCreate(ctx.nodeId, () => ({ sig: '', tuning: null, name: '', error: '', appliedGen: -1 }))
  const theory = getTheory()
  const out = new Map<string, unknown>([['hz', 0], ['cents', 0], ['name', st.name], ['error', st.error]])
  if (!theory) return out
  const mode = ctx.str('mode', 'edo')
  const ref = Math.max(380, Math.min(480, ctx.num('reference', 440)))
  const edo = Math.max(5, Math.min(72, Math.round(ctx.num('edo', 19))))
  const rootPc = Math.max(0, ROOTS.indexOf(ctx.str('root', 'C')))
  const scl = ctx.str('scl', '')
  const sig = `${mode}|${ref}|${edo}|${rootPc}|${mode === 'scala' ? scl : ''}`
  if (st.sig !== sig) {
    st.sig = sig
    st.error = ''
    st.appliedGen = -1
    const baseIndex = 60 + rootPc
    try {
      if (mode === '12') {
        st.tuning = theory.Tuning.edo(12, ref, 69)
        st.name = '12-TET'
      } else if (mode === 'ji') {
        st.tuning = theory.Tuning.ji(JI_12, midiHz(baseIndex, ref), baseIndex, 2)
        st.name = `Just intonation on ${ROOTS[rootPc]}`
      } else if (mode === 'scala') {
        if (!scl.trim()) throw new Error('Paste a .scl file to use a Scala tuning')
        const file = theory.parseScl(scl)
        // Map the scale's 1/1 to the root key at its 12-TET pitch.
        const kbm = theory.parseKbm(`0\n0\n127\n${baseIndex}\n${baseIndex}\n${midiHz(baseIndex, ref)}\n0\n`)
        st.tuning = theory.tuningFromScala(file, kbm)
        st.name = file.description || 'Scala tuning'
      } else {
        st.tuning = theory.Tuning.edo(edo, ref, 69)
        st.name = `${edo}-EDO`
      }
    } catch (e) {
      st.tuning = null
      st.error = String((e as { message?: string })?.message ?? e)
    }
  }
  const b = currentBellows()
  const gen = kernelGeneration()
  if (b && st.tuning && st.appliedGen !== gen) {
    try {
      b.tuning = st.tuning
      st.appliedGen = gen
    } catch (e) {
      st.error = String((e as { message?: string })?.message ?? e)
    }
  }
  if (st.tuning) {
    const note = ctx.num('note', 69)
    const hz = st.tuning.freqOf(note)
    out.set('hz', hz)
    out.set('cents', Number.isFinite(hz) && hz > 0 ? 1200 * Math.log2(hz / midiHz(note, ref)) : 0)
  }
  out.set('name', st.name)
  out.set('error', st.error)
  return out
}

export default defineNode({ ...declaration, executor })
