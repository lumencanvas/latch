import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import declaration from '@/registry/logic/edge/node'

/**
 * Edge (June roadmap Phase 5, "an edge (rising/falling/both) logic node"): fires when a value
 * crosses a threshold. Hysteresis keeps a noisy value hovering at the threshold from firing again
 * and again: after going high it must fall below threshold − hysteresis to count as low.
 */
export const edgeState = defineNodeState<boolean>({ label: 'edge' })

const executor = (ctx: ExecutionContext) => {
  const raw = ctx.inputs.get('value') ?? ctx.controls.get('value')
  const value = typeof raw === 'boolean' ? (raw ? 1 : 0) : Number(raw ?? 0)
  const threshold = ctx.num('threshold', 0.5)
  const hysteresis = Math.max(0, ctx.num('hysteresis', 0))
  const prev = edgeState.get(ctx.nodeId)
  let high: boolean
  if (!Number.isFinite(value)) high = prev ?? false
  else if (prev === undefined) high = value > threshold // first frame: where it is, no edge
  else high = prev ? value >= threshold - hysteresis : value > threshold
  edgeState.set(ctx.nodeId, high)

  const rising = prev === false && high
  const falling = prev === true && !high
  const direction = ctx.str('direction', 'rising')
  const edge = direction === 'both' ? rising || falling : direction === 'falling' ? falling : rising
  return new Map<string, unknown>([
    ['edge', edge ? TRIGGER : 0],
    ['rising', rising ? TRIGGER : 0],
    ['falling', falling ? TRIGGER : 0],
    ['high', high],
  ])
}

export default defineNode({ ...declaration, executor })
