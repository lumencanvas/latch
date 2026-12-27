import { markRaw } from 'vue'
import { defineNode } from '@/engine/defineNode'
import { pressWhilePlaying } from '@/engine/nodePresses'
import type { NodeDefinition } from '@/stores/nodes'
import BuzzPanel from './BuzzPanel.vue'

const definition: NodeDefinition = {
  id: 'neosensory-buzz',
  name: 'Neosensory Buzz',
  version: '1.0.0',
  category: 'devices',
  description: 'Drive a Neosensory Buzz haptic wristband — 4 vibration motors, battery, buttons, LED',
  icon: 'vibrate',
  platforms: ['web', 'electron'],
  requires: ['bluetooth'],
  component: markRaw(BuzzPanel),
  inputs: [
    { id: 'motor1', type: 'number', label: 'Motor 1' },
    { id: 'motor2', type: 'number', label: 'Motor 2' },
    { id: 'motor3', type: 'number', label: 'Motor 3' },
    { id: 'motor4', type: 'number', label: 'Motor 4' },
    { id: 'motors', type: 'data', label: 'Motors' },
    { id: 'intensity', type: 'number', label: 'Intensity' },
    { id: 'pulse', type: 'trigger', label: 'Pulse' },
    { id: 'led', type: 'string', label: 'LED (hex)' },
  ],
  outputs: [
    { id: 'connected', type: 'boolean', label: 'Connected' },
    { id: 'battery', type: 'number', label: 'Battery' },
    { id: 'button', type: 'trigger', label: 'Button' },
    { id: 'status', type: 'string', label: 'Status' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'deviceId', type: 'ble-pair', label: 'Device ID', default: '', props: { placeholder: 'Set by "Add Bluetooth Device"' } },
    { id: 'minIntensity', type: 'number', label: 'Min Intensity', default: 0.12, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'maxIntensity', type: 'number', label: 'Max Intensity', default: 1, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'closedLoop', type: 'toggle', label: 'Closed-loop LRA', default: false },
  ],
  tags: ['neosensory', 'buzz', 'haptic', 'vibration', 'wristband', 'bluetooth', 'ble', 'motor', 'sensory'],
  info: {
    overview:
      'Drives a Neosensory Buzz haptic wristband over Bluetooth. Four motor inputs (0–1) map to the four LRAs and stream live, so vibration can follow audio, an LFO, EEG, or any signal. A Pulse trigger fires a short tap; battery, button presses, and an experimental LED colour are exposed too.',
    tips: [
      'Click "Pair device…" on this node to bind your Buzz, then press Play.',
      'Wire an audio level or LFO into the motor inputs for continuous haptics; use Pulse for discrete taps.',
      'Min/Max Intensity set the byte range each 0–1 value maps into — raise Min if low values feel like nothing.',
      'Closed-loop LRA is louder but can damage the motors at high intensity — leave it off unless you know why.',
    ],
    pairsWith: ['audio-analyser', 'lfo', 'muse-eeg', 'trigger', 'smooth'],
  },
}

export default defineNode({
  definition,
  actions: {
    /** The panel's Test button: a short tap. */
    test: (nodeId) => pressWhilePlaying(nodeId, 'test', 'Buzzing', 'Play the flow to test it'),
  },
})
