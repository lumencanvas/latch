import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import declaration from '@/registry/timing/repeat/node'

interface Burst {
  /** Fires still to come. */
  remaining: number
  index: number
  lastFireMs: number
  lastFireFrame: number
  /** Done fires the frame after the last trigger. */
  doneNext: boolean
}

/** Per-node burst in progress (cleared on Stop and delete). */
export const repeatState = defineNodeState<Burst>({ label: 'repeat' })

const MIN_FRAMES = 2

const executor = (ctx: ExecutionContext) => {
  const now = performance.now()
  const frame = ctx.frameCount
  const count = Math.max(1, Math.min(10000, Math.round(ctx.num('count', 4))))
  const spacing = Math.max(0, ctx.num('spacing', 100))
  const frames = ctx.str('unit', 'ms') === 'frames'
  let s = repeatState.get(ctx.nodeId)

  let fire = false
  let done = false
  if (s?.doneNext) {
    done = true
    s.doneNext = false
  }
  if (ctx.trig('trigger')) {
    s = { remaining: count, index: -1, lastFireMs: -Infinity, lastFireFrame: -Infinity, doneNext: false }
    repeatState.set(ctx.nodeId, s)
    done = false
  }
  if (s && ctx.trig('stop') && s.remaining > 0) {
    s.remaining = 0
    s.doneNext = true
  }
  if (s && s.remaining > 0) {
    const framesSince = frame - s.lastFireFrame
    const due = frames ? framesSince >= Math.max(MIN_FRAMES, spacing) : framesSince >= MIN_FRAMES && now - s.lastFireMs >= spacing
    if (due) {
      fire = true
      s.index++
      s.remaining--
      s.lastFireMs = now
      s.lastFireFrame = frame
      if (s.remaining === 0) s.doneNext = true
    }
  }
  return new Map<string, unknown>([
    ['trigger', fire ? TRIGGER : 0],
    ['index', s ? Math.max(0, s.index) : 0],
    ['done', done ? TRIGGER : 0],
    ['active', !!s && (s.remaining > 0 || fire)],
  ])
}

export default defineNode({ ...declaration, executor })
