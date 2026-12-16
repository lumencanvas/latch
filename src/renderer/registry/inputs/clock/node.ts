import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { sunTimes } from '@/services/time/sun'
import { clockParts } from './logic'

/** The last second, minute and hour seen, per node, so each tick fires once. */
export const clockState = defineNodeState<{ s: number; m: number; h: number }>({ label: 'clock' })

const definition: NodeDefinition = {
  id: 'clock',
  name: 'Clock',
  version: '1.0.0',
  category: 'inputs',
  description: 'The current time and date, sunrise and sunset, and a tick every second, minute and hour.',
  icon: 'clock',
  platforms: ['web', 'electron'],
  inputs: [
    // Wire a Location node here for sunrise and sunset where the device is.
    { id: 'latitude', type: 'number', label: 'Latitude', description: 'Overrides the Latitude control' },
    { id: 'longitude', type: 'number', label: 'Longitude', description: 'Overrides the Longitude control' },
  ],
  outputs: [
    { id: 'hour', type: 'number', label: 'Hour', description: '0–23' },
    { id: 'minute', type: 'number', label: 'Minute', description: '0–59' },
    { id: 'second', type: 'number', label: 'Second', description: '0–59' },
    { id: 'weekday', type: 'number', label: 'Weekday', description: '0 = Sunday … 6 = Saturday' },
    { id: 'day', type: 'number', label: 'Day', description: 'Day of the month, 1–31' },
    { id: 'month', type: 'number', label: 'Month', description: '1–12' },
    { id: 'year', type: 'number', label: 'Year' },
    { id: 'dayPhase', type: 'number', label: 'Day Phase', description: 'How far through the day: 0 at midnight, 0.5 at noon, 1 at midnight' },
    { id: 'sunrise', type: 'number', label: 'Sunrise', description: 'Local time in hours (6.5 = 06:30); −1 when sun times are off or the sun doesn\'t rise' },
    { id: 'sunset', type: 'number', label: 'Sunset', description: 'Local time in hours (18.25 = 18:15); −1 when off or the sun doesn\'t set' },
    { id: 'secondTick', type: 'trigger', label: 'Second Tick', description: 'Fires when the second changes' },
    { id: 'minuteTick', type: 'trigger', label: 'Minute Tick', description: 'Fires when the minute changes' },
    { id: 'hourTick', type: 'trigger', label: 'Hour Tick', description: 'Fires when the hour changes' },
  ],
  controls: [
    { id: 'sun', type: 'toggle', label: 'Sunrise & Sunset', default: false, description: 'Work out sunrise and sunset for the place below' },
    { id: 'latitude', type: 'number', label: 'Latitude (°)', default: 0, description: 'North positive', when: { sun: true }, props: { min: -90, max: 90, step: 0.0001 } },
    { id: 'longitude', type: 'number', label: 'Longitude (°)', default: 0, description: 'East positive', when: { sun: true }, props: { min: -180, max: 180, step: 0.0001 } },
  ],
  tags: ['clock', 'time', 'date', 'hour', 'sunrise', 'sunset', 'clock chop', 'date max', 'schedule', 'day'],
  info: {
    overview:
      'Reads the computer\'s clock every frame: hour, minute, second, date, and Day phase (0 at midnight to 1). Turn on Sunrise & sunset and enter a latitude and longitude to get the local sunrise and sunset. The ticks fire once each time the second, minute or hour changes.',
    tips: [
      'Day phase into a Color Ramp tints an installation through the day.',
      'Compare the hour with Sunset to switch a piece into night mode.',
      'Minute tick into a Counter counts minutes; to fire at a set time, use Schedule.',
      'Wire a Location node into Latitude and Longitude for sun times wherever the device is.',
    ],
    pairsWith: ['color-ramp', 'compare', 'counter', 'location'],
  },
}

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

export default defineNode({ definition, executor })
