import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { currentNodeErrors, errorEventsSince, errorRunStartSeq } from '@/engine/errorEvents'
import { errorFilter } from './catch-errors/logic'
import declaration from '@/registry/logic/catch-errors/node'

interface CatchState {
  seq: number
  message: string
  node: string
  nodeId: string
}

/** Per node: the last error event it read and what it shows. */
export const catchState = defineNodeState<CatchState>({ label: 'catch-errors' })

const executor = (ctx: ExecutionContext) => {
  const s = catchState.getOrCreate(ctx.nodeId, () => {
    // From the start of this run: an error raised in the first frame, before this node ran, counts.
    return { seq: errorRunStartSeq(), message: '', node: '', nodeId: '' }
  })
  const watch = errorFilter(ctx.str('nodes', ''))
  let caught = false
  let cleared = false
  for (const e of errorEventsSince(s.seq)) {
    s.seq = e.seq
    if (e.nodeId === ctx.nodeId || !watch(e)) continue
    if (e.message === null) cleared = true
    else {
      s.message = e.message
      s.node = e.node
      s.nodeId = e.nodeId
      caught = true
    }
  }
  // Counted from the live errors, so ones present before this node started count too.
  let active = 0
  for (const [nodeId, e] of currentNodeErrors()) if (nodeId !== ctx.nodeId && watch({ nodeId, node: e.node, type: e.type })) active++
  return new Map<string, unknown>([
    ['message', s.message],
    ['node', s.node],
    ['nodeId', s.nodeId],
    ['trigger', caught ? TRIGGER : 0],
    ['cleared', cleared ? TRIGGER : 0],
    ['active', active],
  ])
}

export default defineNode({ ...declaration, executor })
