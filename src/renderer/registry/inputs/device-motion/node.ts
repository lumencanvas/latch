import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { requestMotionPermission } from '@/services/input/motion'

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

export default defineNode({
  definition,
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
