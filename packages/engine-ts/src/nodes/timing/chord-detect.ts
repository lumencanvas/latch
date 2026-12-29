import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getTheory, getScale } from '../../services/audio/bellowsTheory'
import declaration from '@/registry/timing/chord-detect/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const raw = ctx.inputs.get('notes')
  const notes = Array.isArray(raw) ? raw.map(Number).filter((n) => Number.isFinite(n)).sort((a, b) => a - b) : []
  const out = new Map<string, unknown>([['chord', ''], ['roman', ''], ['root', ''], ['found', false]])
  const theory = getTheory()
  if (!theory || notes.length < 2) return out
  const pcs: number[] = []
  for (const n of notes) {
    const pc = ((Math.round(n) % 12) + 12) % 12
    if (!pcs.includes(pc)) pcs.push(pc)
  }
  const name = theory.detectChord(pcs, ctx.bool('flats', false))
  if (!name) return out
  out.set('chord', name)
  out.set('found', true)
  try {
    const parsed = theory.parseChord(name.split('/')[0])
    out.set('root', theory.pitchClassName(parsed.root, ctx.bool('flats', false)))
    const scale = getScale(theory, ctx.str('key', 'C'), ctx.str('scaleName', 'major'))
    out.set('roman', theory.chordToRoman(parsed, scale))
  } catch { /* a name the parser does not take back: leave roman empty */ }
  return out
}

export default defineNode({ ...declaration, executor })
