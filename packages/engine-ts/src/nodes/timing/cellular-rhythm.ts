import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import type { ElementaryCA } from 'bellowsjs'
import { defineNodeState } from '@/engine/nodeState'
import { getTheory } from '../../services/audio/bellowsTheory'
import declaration from '@/registry/timing/cellular-rhythm/node'

interface CaState {
  ca: ElementaryCA | null
  sig: string
  step: number
  started: boolean
}
const caState = defineNodeState<CaState>({ label: 'cellular-rhythm' })
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const rule = clamp(Math.round(ctx.num('rule', 110)), 0, 255)
  const width = clamp(Math.round(ctx.num('width', 16)), 4, 64)
  const start = ctx.str('start', 'single')
  const seed = Math.round(ctx.num('seed', 0))
  const st = caState.getOrCreate(ctx.nodeId, () => ({ ca: null, sig: '', step: 0, started: false }))
  const theory = getTheory()
  const out = new Map<string, unknown>([['trigger', 0], ['gate', false], ['step', st.step], ['generation', 0], ['row', []]])
  if (!theory) return out

  const sig = `${rule}|${width}|${start}|${seed}`
  const build = () => {
    const init = start === 'random'
      ? theory.rng(`${ctx.nodeId}:ca:${seed}`)
      : Array.from({ length: width }, (_, i) => (i === Math.floor(width / 2) ? 1 : 0))
    st.ca = new theory.ElementaryCA(rule, width, init)
    st.step = 0
    st.started = false
  }
  if (st.sig !== sig || ctx.trig('reset')) {
    build()
    st.sig = sig
  }
  const ca = st.ca!
  let hit = false
  if (ctx.trig('clock')) {
    if (!st.started) st.started = true // the first edge plays step 0 of generation 0
    else if (++st.step >= width) {
      st.step = 0
      ca.step()
    }
    hit = ca.row[st.step] === 1
  }
  out.set('trigger', hit ? 1 : 0)
  out.set('gate', st.started && ca.row[st.step] === 1)
  out.set('step', st.step)
  out.set('generation', ca.generation)
  out.set('row', Array.from(ca.row))
  return out
}

export default defineNode({ ...declaration, executor })
