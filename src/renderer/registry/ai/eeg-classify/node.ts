/**
 * EEG Classify (roadmap 7.10; DEFERRED_WORK_2026-12.md): learns two of your own brain states from a
 * few labelled minutes of EEG, then says live which one you're in. Takes the EEG output of a reader
 * (Muse EEG today), records takes of each state, and trains a Riemannian tangent-space classifier
 * in @hackbuild/biosignal's wasm core, cross-validated so a take never sits on both sides.
 *
 * The trained model (a few hundred numbers) is saved in the node's data, so the flow carries it;
 * presets and scenes don't touch it (it's not a control).
 */
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { press } from '@/engine/nodePresses'

const definition: NodeDefinition = {
  id: 'eeg-classify',
  name: 'EEG Classify',
  version: '1.0.0',
  category: 'ai',
  description: 'Learns two of your own brain states from a few labelled minutes of EEG (focus and rest, imagined left and right hand), then says live which one you are in',
  icon: 'brain',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'eeg', type: 'data', label: 'EEG', description: "A reader's EEG output, every sample: Muse EEG's EEG (all samples)." },
    { id: 'recordA', type: 'trigger', label: 'Record A', description: 'Records one take of state A, Take Length long.' },
    { id: 'recordB', type: 'trigger', label: 'Record B', description: 'Records one take of state B.' },
    { id: 'train', type: 'trigger', label: 'Train', description: 'Learns from every take so far, and saves the model in the flow.' },
    { id: 'clear', type: 'trigger', label: 'Clear Takes', description: 'Forgets the takes (the saved model stays until the next Train).' },
  ],
  outputs: [
    { id: 'state', type: 'string', label: 'State', description: 'The name of the state it thinks you are in.' },
    { id: 'index', type: 'number', label: 'Index', description: '0 for A, 1 for B; -1 with no model yet.' },
    { id: 'confidence', type: 'number', label: 'Confidence', description: 'How sure, 0.5 (a guess) to 1.' },
    { id: 'probB', type: 'number', label: 'B Probability', description: 'How likely state B is, 0–1: a smooth value to map.' },
    { id: 'accuracy', type: 'number', label: 'Accuracy', description: 'Cross-validated accuracy of the model, 0–1 (-1 until each state has two takes).' },
    { id: 'recording', type: 'number', label: 'Recording', description: 'Progress through the take being recorded, 0–1 (0 when not recording).' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    { id: 'nameA', type: 'text', label: 'State A', default: 'Rest' },
    { id: 'nameB', type: 'text', label: 'State B', default: 'Focus' },
    { id: 'takeSec', type: 'number', label: 'Take Length (s)', default: 10, props: { min: 3, max: 60, step: 1 }, description: 'How long each Record takes. Several short takes of each state train better than one long one.' },
    {
      id: 'windowSec', type: 'select', label: 'Window', default: 1,
      props: { options: [{ label: '0.5 s (faster, noisier)', value: 0.5 }, { label: '1 s', value: 1 }, { label: '2 s (steadier, slower)', value: 2 }] },
      description: 'How much EEG each answer looks at. Takes effect at the next Train.',
    },
    {
      id: 'bandSet', type: 'select', label: 'Rhythms', default: 'alpha-beta',
      props: {
        options: [
          { label: 'Alpha + beta (focus, rest, eyes closed)', value: 'alpha-beta' },
          { label: 'Theta + alpha + beta (drowsy, meditation)', value: 'theta-alpha-beta' },
          { label: 'Four bands, 8–30 Hz (imagined movement)', value: 'motor' },
        ],
      },
      description: 'Which brain rhythms it compares. Takes effect at the next Train.',
    },
    {
      id: 'notch', type: 'select', label: 'Mains Filter', default: 0,
      props: { options: [{ label: 'Off', value: 0 }, { label: '50 Hz', value: 50 }, { label: '60 Hz', value: 60 }] },
      description: 'Removes hum from the mains supply. The rhythms used are all below 30 Hz, so it seldom matters.',
    },
  ],
  ui: {
    rows: [
      { inline: true, widgets: [{ type: 'text', bind: 'nameA', label: 'State A' }, { type: 'text', bind: 'nameB', label: 'State B' }] },
      { inline: true, widgets: [{ type: 'button', bind: 'recordA', label: 'Record A' }, { type: 'button', bind: 'recordB', label: 'Record B' }] },
      { inline: true, widgets: [{ type: 'button', bind: 'train', label: 'Train' }, { type: 'button', bind: 'clear', label: 'Clear Takes' }] },
      { widgets: [{ type: 'number', bind: 'takeSec', label: 'Take Length (s)' }] },
      { surfaces: ['panel'], widgets: [{ type: 'select', bind: 'windowSec', label: 'Window' }] },
      { surfaces: ['panel'], widgets: [{ type: 'select', bind: 'bandSet', label: 'Rhythms' }] },
      { surfaces: ['panel'], widgets: [{ type: 'select', bind: 'notch', label: 'Mains Filter' }] },
      { widgets: [{ type: 'readout', bind: 'state', source: 'output', label: 'State' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['eeg', 'brain', 'bci', 'muse', 'classify', 'train', 'focus', 'meditation', 'motor imagery', 'neurofeedback', 'riemannian'],
  info: {
    overview:
      "Teach it two of your own brain states, then use them live. Wire Muse EEG's EEG (all samples) into EEG, press Play, then Record A while you're in the first state (eyes closed and relaxed, say) and Record B in the second (eyes open, doing mental arithmetic). Record two or three takes of each, alternating, then Train: it learns which pattern of rhythms across the electrodes goes with which state, reports how well that holds on takes it didn't learn from, and from then on says which state you are in, several times a second. The model is saved in the flow.",
    tips: [
      'Start with an easy pair: eyes closed against eyes open. Alpha rhythm makes it obvious, and you can see it working before trying subtler states.',
      'Sit still and relax your jaw while recording: blinks and clenches are bigger than brain signals.',
      'Accuracy near 0.5 means it found nothing to tell the states apart: record cleaner takes, or pick other Rhythms.',
      'Wire B Probability through a Smooth node to drive a light, a sound or a shader.',
    ],
    pairsWith: ['muse-eeg', 'smooth', 'map-range', 'monitor'],
  },
}

export default defineNode({
  definition,
  actions: {
    recordA: (nodeId) => press(nodeId, 'recordA'),
    recordB: (nodeId) => press(nodeId, 'recordB'),
    train: (nodeId) => press(nodeId, 'train'),
    clear: (nodeId) => press(nodeId, 'clear'),
  },
})
