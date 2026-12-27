import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { acquirePagePointer, getPagePointer, getPointer } from '@/services/input/pointer'
import declaration from '@/registry/inputs/pointer/node'

/**
 * Per node: presses already reported (for Click) and, in Whole page mode, the hold that keeps
 * the window listeners alive. Released on Stop and when the node is deleted.
 */
export const pointerNodeState = defineNodeState<{ presses: number; releasePage: (() => void) | null }>({
  label: 'pointer',
  dispose: (s) => s.releasePage?.(),
})

const executor = (ctx: ExecutionContext) => {
  const wantsPage = ctx.str('area', 'output') === 'page'
  const s = pointerNodeState.getOrCreate(ctx.nodeId, () => ({ presses: -1, releasePage: null }))
  if (wantsPage && !s.releasePage) s.releasePage = acquirePagePointer()
  if (!wantsPage && s.releasePage) {
    s.releasePage()
    s.releasePage = null
  }
  const p = wantsPage ? getPagePointer() : getPointer()
  // The first frame only records the count: presses before the node existed aren't clicks.
  const clicked = s.presses >= 0 && p.presses !== s.presses
  s.presses = p.presses
  return new Map<string, unknown>([
    ['x', p.x],
    ['y', p.y],
    ['down', p.down],
    ['buttons', p.buttons],
    ['wheel', p.wheel],
    ['pressure', p.pressure],
    ['tiltX', p.tiltX],
    ['tiltY', p.tiltY],
    ['pointerType', p.pointerType],
    ['touches', p.touches],
    ['count', p.touches.length],
    ['click', clicked ? TRIGGER : 0],
  ])
}

export default defineNode({ ...declaration, executor })
