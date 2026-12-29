import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { getTheory, getScale } from '../../services/audio/bellowsTheory'
import declaration from '@/registry/timing/lsystem-melody/node'

interface LState {
  sig: string
  degrees: (number | null)[]
  symbols: string[]
  text: string
  step: number
  started: boolean
}
const lState = defineNodeState<LState>({ label: 'lsystem-melody' })

/** "A=AB, B=CA" → { A: 'AB', B: 'CA' } */
export function parseRules(text: string): Record<string, string> {
  const rules: Record<string, string> = {}
  for (const part of text.split(',')) {
    const m = /^\s*(\S)\s*=\s*(.*?)\s*$/.exec(part)
    if (m) rules[m[1]] = m[2]
  }
  return rules
}

/** "A=0, B=2, -=rest" → { A: 0, B: 2, '-': null } */
export function parseMapping(text: string): Record<string, number | null> {
  const map: Record<string, number | null> = {}
  for (const part of text.split(',')) {
    const m = /^\s*(\S)\s*=\s*(\S+)\s*$/.exec(part)
    if (!m) continue
    if (/^rest$/i.test(m[2])) map[m[1]] = null
    else if (Number.isFinite(Number(m[2]))) map[m[1]] = Math.round(Number(m[2]))
  }
  return map
}

/** Longest grown string kept (a rule like A=AA doubles every generation). */
const MAX_LENGTH = 4096

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const st = lState.getOrCreate(ctx.nodeId, () => ({ sig: '', degrees: [], symbols: [], text: '', step: 0, started: false }))
  const theory = getTheory()
  const out = new Map<string, unknown>([['note', 60], ['trigger', 0], ['gate', false], ['symbol', ''], ['step', 0], ['length', 0], ['sequence', '']])
  if (!theory) return out
  const axiom = ctx.str('axiom', 'A')
  const rulesText = ctx.str('rules', '')
  const gens = Math.max(0, Math.min(8, Math.round(ctx.num('generations', 4))))
  const mappingText = ctx.str('mapping', '')
  const sig = `${axiom}|${rulesText}|${gens}|${mappingText}`
  if (st.sig !== sig) {
    const grown = theory.lsystem(axiom, parseRules(rulesText), gens).slice(0, MAX_LENGTH)
    const mapping = parseMapping(mappingText)
    st.symbols = [...grown].filter((c) => c in mapping)
    st.degrees = theory.mapToDegrees(st.symbols.join(''), mapping)
    st.text = grown
    st.sig = sig
    st.step = 0
    st.started = false
  }
  if (ctx.trig('reset')) { st.step = 0; st.started = false }
  const n = st.degrees.length
  let fire = false
  if (ctx.trig('clock') && n > 0) {
    if (!st.started) st.started = true
    else st.step = (st.step + 1) % n
    fire = st.degrees[st.step] != null
  }
  const scale = getScale(theory, ctx.str('root', 'C'), ctx.str('scaleName', 'minor pentatonic'))
  const deg = n > 0 ? st.degrees[st.step] : null
  const octave = Math.max(1, Math.min(7, Math.round(ctx.num('octave', 4))))
  if (deg != null) out.set('note', Math.max(0, Math.min(127, scale.degreeToMidi(deg, octave))))
  out.set('trigger', fire ? 1 : 0)
  out.set('gate', st.started && deg != null)
  out.set('symbol', st.symbols[st.step] ?? '')
  out.set('step', st.step)
  out.set('length', n)
  out.set('sequence', st.text.length > 256 ? st.text.slice(0, 256) + '…' : st.text)
  return out
}

export default defineNode({ ...declaration, executor })
