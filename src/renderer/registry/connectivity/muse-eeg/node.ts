import { markRaw } from 'vue'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import MuseHeadMap from './MuseHeadMap.vue'

const definition: NodeDefinition = {
  id: 'muse-eeg',
  name: 'Muse EEG',
  version: '1.0.0',
  category: 'devices',
  description: 'Muse 2 EEG headband: raw channels, δ/θ/α/β/γ band powers, blink & jaw-clench, focus/calm, contact & battery',
  icon: 'brain',
  platforms: ['web', 'electron'],
  requires: ['bluetooth'],
  component: markRaw(MuseHeadMap),
  inputs: [],
  outputs: [
    { id: 'TP9', type: 'number', label: 'TP9' },
    { id: 'AF7', type: 'number', label: 'AF7' },
    { id: 'AF8', type: 'number', label: 'AF8' },
    { id: 'TP10', type: 'number', label: 'TP10' },
    { id: 'delta', type: 'number', label: 'δ Delta' },
    { id: 'theta', type: 'number', label: 'θ Theta' },
    { id: 'alpha', type: 'number', label: 'α Alpha' },
    { id: 'beta', type: 'number', label: 'β Beta' },
    { id: 'gamma', type: 'number', label: 'γ Gamma' },
    { id: 'focus', type: 'number', label: 'Focus (β/α)' },
    { id: 'calm', type: 'number', label: 'Calm (α/θ)' },
    { id: 'blink', type: 'trigger', label: 'Blink' },
    { id: 'clench', type: 'trigger', label: 'Jaw Clench' },
    { id: 'contact', type: 'data', label: 'Contact' },
    { id: 'battery', type: 'number', label: 'Battery' },
    { id: 'eeg', type: 'data', label: 'EEG (all samples)', description: 'Every sample since the last frame from all four electrodes, 256 a second: wire it into EEG Classify.' },
  ],
  controls: [
    {
      id: 'deviceId',
      type: 'ble-pair',
      label: 'Device ID',
      default: '',
      props: { placeholder: 'Set by "Add Bluetooth Device"' },
    },
    {
      id: 'preset',
      type: 'select',
      label: 'Preset',
      default: 'p50',
      props: {
        options: [
          { label: 'p50 — EEG + PPG', value: 'p50' },
          { label: 'p21 — EEG only', value: 'p21' },
          { label: 'p20 — EEG (low power)', value: 'p20' },
        ],
      },
    },
    { id: 'blinkThreshold', type: 'number', label: 'Blink Threshold (µV)', default: 110, props: { min: 20, max: 400, step: 5 } },
    { id: 'clenchThreshold', type: 'number', label: 'Clench Threshold (×)', default: 3, props: { min: 1.5, max: 8, step: 0.5 } },
    {
      id: 'bandMode',
      type: 'select',
      label: 'Band Mode',
      default: 'absolute',
      props: { options: [{ label: 'Absolute (µV²)', value: 'absolute' }, { label: 'Relative (0–1)', value: 'relative' }] },
    },
  ],
  tags: ['muse', 'eeg', 'brain', 'bci', 'bluetooth', 'ble', 'neuro', 'alpha', 'meditation'],
  info: {
    overview: 'Streams live EEG from a Muse 2 headband: four raw electrode channels (TP9/AF7/AF8/TP10), δ/θ/α/β/γ band powers, blink and jaw-clench triggers, focus (β/α) and calm (α/θ) indices, per-electrode contact quality, and battery. Pair the headband with the "Add Bluetooth Device" panel, then Play.',
    tips: [
      'Click "Pair device…" on this node to bind a Muse, or use the "Add Bluetooth Device" panel (Bluetooth icon in the header) to drop a pre-bound node.',
      'Watch the head map: the electrode halos fill in as contact improves. Green ≈ good contact.',
      'Blink and Jaw Clench are trigger outputs — wire them to fire events; tune their thresholds if they miss or double-fire.',
    ],
    pairsWith: ['smooth', 'threshold', 'trigger', 'oscilloscope', 'console'],
  },
}

export default defineNode({ definition })
