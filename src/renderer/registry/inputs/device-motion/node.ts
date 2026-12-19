import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { acquireMotion, getMotion, getMotionPermission, requestMotionPermission } from '@/services/input/motion'

/** Per node: the sensor hold and when the last shake fired. Released on Stop and on delete. */
export const motionNodeState = defineNodeState<{ release: () => void; lastShake: number; events: number }>({
  label: 'device-motion',
  dispose: (s) => s.release(),
})

const definition: NodeDefinition = {
  id: 'device-motion',
  name: 'Phone Motion',
  version: '1.0.0',
  category: 'inputs',
  description: 'How a phone or tablet is tilted, turned and shaken.',
  icon: 'smartphone',
  platforms: ['web'],
  inputs: [],
  outputs: [
    { id: 'tiltX', type: 'number', label: 'Tilt X', description: 'Left/right tilt, degrees (−90 to 90)' },
    { id: 'tiltY', type: 'number', label: 'Tilt Y', description: 'Front/back tilt, degrees (−180 to 180)' },
    { id: 'heading', type: 'number', label: 'Heading', description: 'Compass heading, degrees from north' },
    { id: 'accelX', type: 'number', label: 'Accel X', description: 'm/s², gravity removed where the device can' },
    { id: 'accelY', type: 'number', label: 'Accel Y', description: 'm/s²' },
    { id: 'accelZ', type: 'number', label: 'Accel Z', description: 'm/s²' },
    { id: 'rotationRate', type: 'array', label: 'Rotation Rate', description: '[alpha, beta, gamma], degrees per second' },
    { id: 'shake', type: 'trigger', label: 'Shake', description: 'Fires when shaken harder than Shake threshold' },
    { id: 'status', type: 'string', label: 'Status', description: 'listening, waiting for motion, tap Allow motion, or not allowed' },
  ],
  controls: [
    { id: 'shakeThreshold', type: 'slider', label: 'Shake Threshold (m/s²)', default: 15, description: 'How hard a shake must be', props: { min: 5, max: 40, step: 0.5 } },
  ],
  ui: {
    rows: [
      // iPhone and iPad only send motion after a tap on this button.
      { widgets: [{ type: 'button', bind: 'allow', label: 'Allow motion' }] },
      { widgets: [{ type: 'slider', bind: 'shakeThreshold', label: 'Shake (m/s²)' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['motion', 'accelerometer', 'gyroscope', 'tilt', 'orientation', 'compass', 'shake', 'phone', 'accelerometer chop', 'mobile'],
  info: {
    overview:
      'Reads the motion sensors of a phone or tablet: tilt, compass heading, acceleration and rotation rate, plus a Shake trigger. Open LATCH on the phone itself. On iPhone and iPad, tap Allow motion first; other phones send motion straight away. Desktops and laptops have no motion sensors.',
    tips: [
      'Tilt X and Tilt Y into an XY position steer something by tilting the phone.',
      'Shake into a Counter or an Envelope for a shake-to-trigger.',
      'Smooth the tilt values before mapping them: raw sensors jitter.',
    ],
    pairsWith: ['smooth', 'map-range', 'envelope-visual', 'counter'],
  },
}

const executor = (ctx: ExecutionContext) => {
  // Start from the readings seen so far: one left over from an earlier run isn't a new shake. No
  // shake yet: the first counts however soon it comes (from 0, one in the page's first 400 ms didn't).
  const s = motionNodeState.getOrCreate(ctx.nodeId, () => ({ release: acquireMotion(), lastShake: -Infinity, events: getMotion().events }))
  const m = getMotion()
  const magnitude = Math.hypot(m.accelX, m.accelY, m.accelZ)
  const now = performance.now()
  // Only a new reading can be a shake (the last one stays in state), and one shake per 400 ms:
  // a single shake crosses the threshold for several readings in a row.
  const fresh = m.events !== s.events
  s.events = m.events
  const shake = fresh && magnitude > ctx.num('shakeThreshold', 15) && now - s.lastShake > 400
  if (shake) s.lastShake = now
  const permission = getMotionPermission()
  const status =
    permission === 'denied' ? 'not allowed (allow it in the browser settings)'
      : permission === 'unknown' ? 'tap Allow motion'
        : m.events > 0 ? 'listening' : 'waiting for motion (no sensor on this device?)'
  return new Map<string, unknown>([
    ['tiltX', m.tiltX],
    ['tiltY', m.tiltY],
    ['heading', m.heading],
    ['accelX', m.accelX],
    ['accelY', m.accelY],
    ['accelZ', m.accelZ],
    ['rotationRate', m.rotationRate],
    ['shake', shake ? TRIGGER : 0],
    ['status', status],
  ])
}

export default defineNode({
  definition,
  executor,
  requires: ['deviceMotion'],
  actions: {
    // Runs inside the tap: iOS only shows its motion prompt then.
    allow: async () => {
      const result = await requestMotionPermission()
      if (result === 'granted') return 'Motion allowed'
      if (result === 'denied') return 'Not allowed: turn on Motion & Orientation access in the browser settings'
      return 'Nothing to allow here: this browser sends motion without asking. Desktops and laptops have no motion sensors; open LATCH on a phone.'
    },
  },
})
