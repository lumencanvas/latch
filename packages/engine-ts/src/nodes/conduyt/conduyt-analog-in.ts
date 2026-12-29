import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { attach, conduytNodeState, shownError } from '@/registry/conduyt/shared'
import declaration from '@/registry/conduyt/conduyt-analog-in/node'

const state = conduytNodeState<{ smooth: number | null }>('conduyt-analog-in')

const executor = (ctx: ExecutionContext) => {
  const { st, board } = attach(ctx, state, () => ({ smooth: null }))
  let raw: number | null = null
  if (board) {
    board.watch(st.owner, ctx.str('pin', 'A0').trim() || 'A0', 'analog')
    raw = board.value(st.owner)
  }
  const full = Number(ctx.controls.get('resolution')) || 1023
  let value = st.extra.smooth ?? 0
  if (raw !== null) {
    const v = Math.max(0, Math.min(1, raw / full))
    const k = Math.max(0, Math.min(0.98, ctx.num('smoothing', 0.5)))
    value = st.extra.smooth === null ? v : st.extra.smooth * k + v * (1 - k)
    st.extra.smooth = value
  }
  return new Map<string, unknown>([['value', value], ['raw', raw ?? 0], ['error', shownError(st, board, ctx) || board?.readError(st.owner) || '']])
}

export default defineNode({ ...declaration, executor })
