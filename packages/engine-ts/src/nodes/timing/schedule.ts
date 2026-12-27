import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { takePress } from '@/engine/nodePresses'
import { TRIGGER } from '@/engine/trigger'
import {
  ScheduleWake,
  describeNext,
  nextTime,
  parseTimes,
  type ScheduleDays,
  type ScheduleSpec,
} from '@/services/time/schedule'
import declaration from '@/registry/timing/schedule/node'

interface ScheduleState {
  /** What the next time was worked out for; a change recomputes it. */
  key: string
  nextAt: number | null
  error: string
  wake: ScheduleWake
}

export const scheduleState = defineNodeState<ScheduleState>({
  label: 'schedule',
  dispose: (st) => st.wake.disarm(),
})

function readSpec(ctx: ExecutionContext): { spec: ScheduleSpec | null; error: string } {
  const days = (['every', 'weekdays', 'weekends'].includes(ctx.str('days', 'every')) ? ctx.str('days', 'every') : 'every') as ScheduleDays
  const mode = ctx.str('mode', 'time')
  if (mode === 'cron') {
    const pattern = ctx.str('cron', '0 * * * *').trim()
    return pattern ? { spec: { mode: 'cron', pattern }, error: '' } : { spec: null, error: 'type a cron pattern, like 0 * * * * (every hour)' }
  }
  if (mode === 'sun') {
    // Rounded so a wired Location's jitter doesn't recompute (a few metres moves sunset by nothing).
    const round = (v: number) => Math.round(v * 1000) / 1000
    return {
      spec: {
        mode: 'sun',
        event: ctx.str('event', 'sunset') === 'sunrise' ? 'sunrise' : 'sunset',
        offsetMin: Math.max(-720, Math.min(720, ctx.num('offset', 0))),
        latitude: round(Math.max(-90, Math.min(90, ctx.num('latitude', 0)))),
        longitude: round(Math.max(-180, Math.min(180, ctx.num('longitude', 0)))),
        days,
      },
      error: '',
    }
  }
  const { times, error } = parseTimes(ctx.str('times', '09:00'))
  return error ? { spec: null, error } : { spec: { mode: 'time', times, days }, error: '' }
}

const executor = (ctx: ExecutionContext) => {
  const st = scheduleState.getOrCreate(ctx.nodeId, () => ({ key: '', nextAt: null, error: '', wake: new ScheduleWake() }))
  const enabledIn = ctx.inputs.get('enabled')
  const enabled = enabledIn !== undefined ? !!enabledIn : ctx.bool('enabled', true)
  const now = Date.now()

  // Fire first, with the time worked out before: a setting changing in the same frame must not lose it.
  let fire = takePress(ctx.nodeId, 'fire')
  const due = enabled && st.nextAt !== null && now >= st.nextAt
  if (due) {
    fire = true
    st.wake.fired()
  }

  const { spec, error } = readSpec(ctx)
  const key = `${enabled}|${JSON.stringify(spec)}`
  if (due || key !== st.key) {
    st.key = key
    st.error = error
    st.nextAt = null
    if (spec && enabled) {
      try {
        st.nextAt = nextTime(spec, new Date(now))?.getTime() ?? null
        if (st.nextAt === null) st.error = spec.mode === 'sun' ? `no ${spec.event} at this place in the next year` : "this pattern doesn't fire again"
      } catch (e) {
        st.error = (e as Error).message
      }
    }
    // With this frame's now, so a frame reads the clock once.
    st.wake.arm(st.nextAt, now)
  }

  const next = st.nextAt !== null ? describeNext(new Date(st.nextAt), new Date(now)) : enabled ? '' : 'off'
  const result = new Map<string, unknown>([
    ['trigger', fire ? TRIGGER : 0],
    ['next', next],
    ['nextIn', st.nextAt !== null ? Math.max(0, (st.nextAt - now) / 1000) : -1],
  ])
  if (st.error) result.set('_error', st.error)
  return result
}

export default defineNode({ ...declaration, executor })
