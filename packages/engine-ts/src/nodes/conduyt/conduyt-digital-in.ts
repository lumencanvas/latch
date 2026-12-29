import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { attach, conduytNodeState, shownError } from '@/registry/conduyt/shared'
import declaration from '@/registry/conduyt/conduyt-digital-in/node'

const state = conduytNodeState<{ last: boolean | null }>('conduyt-digital-in')

const executor = (ctx: ExecutionContext) => {
  const { st, board } = attach(ctx, state, () => ({ last: null }))
  let raw: number | null = null
  if (board) {
    const pullup = ctx.bool('pullup', true)
    board.watch(st.owner, ctx.str('pin', '2').trim() || '2', pullup ? 'pullup' : 'digital')
    raw = board.value(st.owner)
  }
  const pressed = raw === null ? false : (raw !== 0) !== ctx.bool('activeLow', true)
  const was = st.extra.last
  st.extra.last = raw === null ? null : pressed
  return new Map<string, unknown>([
    ['pressed', pressed],
    ['down', was === false && pressed ? 1 : 0],
    ['up', was === true && !pressed ? 1 : 0],
    ['raw', raw ?? 0],
    ['error', shownError(st, board, ctx) || board?.readError(st.owner) || ''],
  ])
}

export default defineNode({ ...declaration, executor })
