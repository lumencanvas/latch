import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { ScheduleWake, describeNext, nextTime, parseTimes, type ScheduleDays, type ScheduleSpec } from '@/services/time/schedule'

interface ScheduleState {
  /** What the next time was worked out for; a change recomputes it. */
  key: string
  nextAt: number | null
  error: string
  wake: ScheduleWake
}

/** Fire now presses waiting for the node's next frame. */
const fireNow = new Set<string>()

export const scheduleState = defineNodeState<ScheduleState>({
  label: 'schedule',
  dispose: (st, nodeId) => {
    st.wake.disarm()
    fireNow.delete(nodeId)
  },
})

const DAYS = [
  { value: 'every', label: 'Every day' },
  { value: 'weekdays', label: 'Weekdays (Mon–Fri)' },
  { value: 'weekends', label: 'Weekends' },
]

const definition: NodeDefinition = {
  id: 'schedule',
  name: 'Schedule',
  version: '1.0.0',
  category: 'timing',
  description: 'Fires at set times: every day at a time, at sunrise or sunset, or on a cron pattern.',
  icon: 'calendar-clock',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'enabled', type: 'boolean', label: 'Enabled', description: 'Overrides the Enabled control' },
    // Wire a Location node here for sunrise and sunset where the device is.
    { id: 'latitude', type: 'number', label: 'Latitude', description: 'Overrides the Latitude control' },
    { id: 'longitude', type: 'number', label: 'Longitude', description: 'Overrides the Longitude control' },
  ],
  outputs: [
    { id: 'trigger', type: 'trigger', label: 'Trigger', description: 'Fires at each scheduled time' },
    { id: 'next', type: 'string', label: 'Next', description: 'When it fires next, like "today 18:42"' },
    { id: 'nextIn', type: 'number', label: 'Next in (s)', description: 'Seconds until it fires next; −1 when it won\'t' },
  ],
  controls: [
    {
      id: 'mode', type: 'select', label: 'Fire', default: 'time', description: 'When to fire',
      props: { options: [{ value: 'time', label: 'At a time' }, { value: 'sun', label: 'At sunrise or sunset' }, { value: 'cron', label: 'On a cron pattern' }] },
    },
    { id: 'times', type: 'text', label: 'Times', default: '09:00', description: 'One or more, like 09:00, 18:30 (or 6:30 pm)', when: { mode: 'time' } },
    {
      id: 'event', type: 'select', label: 'Sun', default: 'sunset', when: { mode: 'sun' },
      props: { options: [{ value: 'sunrise', label: 'Sunrise' }, { value: 'sunset', label: 'Sunset' }] },
    },
    { id: 'offset', type: 'number', label: 'Offset (min)', default: 0, description: 'Minutes before (−) or after (+) the sun event', when: { mode: 'sun' }, props: { min: -720, max: 720, step: 1 } },
    { id: 'latitude', type: 'number', label: 'Latitude (°)', default: 0, description: 'North positive', when: { mode: 'sun' }, props: { min: -90, max: 90, step: 0.0001 } },
    { id: 'longitude', type: 'number', label: 'Longitude (°)', default: 0, description: 'East positive', when: { mode: 'sun' }, props: { min: -180, max: 180, step: 0.0001 } },
    { id: 'days', type: 'select', label: 'Days', default: 'every', description: 'Which days it fires on', when: { mode: { in: ['time', 'sun'] } }, props: { options: DAYS } },
    { id: 'cron', type: 'text', label: 'Cron Pattern', default: '0 * * * *', description: 'minute hour day month weekday (an optional seconds field first); 0 * * * * = every hour', when: { mode: 'cron' } },
    { id: 'enabled', type: 'toggle', label: 'Enabled', default: true },
  ],
  ui: {
    rows: [
      // Node-RED's inject button: try what the schedule starts without waiting for the time.
      { widgets: [{ type: 'button', bind: 'fire', label: 'Fire now' }] },
      { widgets: [{ type: 'select', bind: 'mode', label: 'Fire' }] },
      { when: { mode: 'time' }, widgets: [{ type: 'text', bind: 'times', label: 'Times' }] },
      { when: { mode: 'sun' }, widgets: [{ type: 'select', bind: 'event', label: 'Sun' }, { type: 'number', bind: 'offset', label: 'Offset (min)' }] },
      { when: { mode: { in: ['time', 'sun'] } }, widgets: [{ type: 'select', bind: 'days', label: 'Days' }] },
      { when: { mode: 'cron' }, widgets: [{ type: 'text', bind: 'cron', label: 'Cron' }] },
      { widgets: [{ type: 'toggle', bind: 'enabled', label: 'Enabled' }] },
      { surfaces: ['panel'], when: { mode: 'sun' }, inline: true, widgets: [{ type: 'number', bind: 'latitude', label: 'Latitude (°)' }, { type: 'number', bind: 'longitude', label: 'Longitude (°)' }] },
      { widgets: [{ type: 'readout', bind: 'next', source: 'output', label: 'Next' }] },
    ],
  },
  tags: ['schedule', 'cron', 'timer', 'alarm', 'time of day', 'daily', 'sunset', 'sunrise', 'opening hours', 'inject', 'node-red inject', 'at time', 'calendar'],
  info: {
    overview:
      'Fires its Trigger at set times while the flow plays: every day at one or more times, at sunrise or sunset (shifted by minutes, for your latitude and longitude), or on a cron pattern for anything else. Days narrows it to weekdays or weekends. Next shows when it fires next, and Fire now tries it straight away. It keeps firing while the window is hidden. Times passed while the flow was stopped are not made up.',
    tips: [
      'Two Schedules (09:00 and 18:00) into a Toggle\'s set and reset inputs switch an installation on and off each day.',
      'At sunrise or sunset with an Offset of −30 starts the evening look half an hour before dark; wire a Location node into Latitude and Longitude to follow the device.',
      'Cron covers the rest: */15 * * * * is every quarter hour, 0 9 * * 1 is Mondays at 09:00, and a sixth field in front adds seconds.',
      'For a fixed number of seconds or milliseconds between ticks, use Interval.',
    ],
    pairsWith: ['toggle', 'cue-list', 'interval', 'clock', 'location'],
  },
}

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
  let fire = fireNow.delete(ctx.nodeId)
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

export default defineNode({
  definition,
  executor,
  actions: {
    fire: async (nodeId) => {
      const { useRuntimeStore } = await import('@/stores/runtime')
      if (!useRuntimeStore().isRunning) return 'Press Play first: Fire now sends Trigger while the flow plays'
      fireNow.add(nodeId)
      return 'Fired'
    },
  },
})
