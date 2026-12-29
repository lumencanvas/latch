import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getTheory, getScale } from '../../services/audio/bellowsTheory'
import declaration from '@/registry/timing/scale-quantize/node'

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const rawNote = Math.round(ctx.num('note', 60))
  const transpose = (ctx.controls.get('transpose') as number) ?? 0
  const root = (ctx.controls.get('root') as string) ?? 'C'
  const name = (ctx.controls.get('scaleName') as string) ?? 'major'
  // Pass the incoming trigger edge through as a one-frame pulse (changes note, not timing).
  const trig = ctx.trig('trigger')

  const theory = getTheory()
  let outNote: number
  let degree = -1
  let inScale = false

  if (theory) {
    const scale = getScale(theory, root, name) // guards unknown name → falls back to major
    const quantized = scale.quantize(rawNote)
    inScale = scale.contains(rawNote)
    // Degree = index of the output's pitch-class offset within the scale's intervals.
    const rel = ((theory.pitchClass(quantized) - scale.rootPc) % 12 + 12) % 12
    degree = scale.intervals.indexOf(rel)
    outNote = clamp(quantized + transpose, 0, 127)
  } else {
    // Theory module still loading — pass the note through (un-quantized but valid).
    outNote = clamp(rawNote + transpose, 0, 127)
  }

  const outputs = new Map<string, unknown>()
  outputs.set('note', outNote)
  outputs.set('trigger', trig ? 1 : 0)
  outputs.set('degree', degree)
  outputs.set('inScale', inScale)
  return outputs
}

export default defineNode({ ...declaration, executor })
