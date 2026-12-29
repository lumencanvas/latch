import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { sunTimes } from '@/services/time/sun'
import { clockParts } from './clock/logic'
import declaration from '@/registry/inputs/clock/node'

/** The last second, minute and hour seen, per node, so each tick fires once. */
export const clockState = defineNodeState<{ s: number; m: number; h: number }>({ label: 'clock' })

const executor = (ctx: ExecutionContext) => {
  // Through Date.now(), the one clock reading a page can stub (and the vector recorder records).
  const now = new Date(Date.now())
  const p = clockParts(now)
  const last = clockState.get(ctx.nodeId)
  clockState.set(ctx.nodeId, { s: p.second, m: p.minute, h: p.hour })

  let sunrise = -1
  let sunset = -1
  if (ctx.bool('sun', false)) {
    const t = sunTimes(now, ctx.num('latitude', 0), ctx.num('longitude', 0))
    sunrise = t.sunrise ?? -1
    sunset = t.sunset ?? -1
  }
  return new Map<string, unknown>([
    ['hour', p.hour],
    ['minute', p.minute],
    ['second', p.second],
    ['weekday', p.weekday],
    ['day', p.day],
    ['month', p.month],
    ['year', p.year],
    ['dayPhase', p.dayPhase],
    ['sunrise', sunrise],
    ['sunset', sunset],
    // No tick on the first frame: nothing has changed yet.
    ['secondTick', last && last.s !== p.second ? TRIGGER : 0],
    ['minuteTick', last && last.m !== p.minute ? TRIGGER : 0],
    ['hourTick', last && last.h !== p.hour ? TRIGGER : 0],
  ])
}

export default defineNode({ ...declaration, executor })
