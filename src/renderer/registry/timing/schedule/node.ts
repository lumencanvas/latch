import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { pressWhilePlaying } from '@/engine/nodePresses'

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

export default defineNode({
  definition,
  actions: {
    fire: (nodeId) => pressWhilePlaying(nodeId, 'fire', 'Fired', 'Press Play first: Fire now sends Trigger while the flow plays'),
  },
})
