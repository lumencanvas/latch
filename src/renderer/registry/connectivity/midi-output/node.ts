import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const NOTE = { messages: 'note' }

const definition: NodeDefinition = {
  id: 'midi-output',
  name: 'MIDI Output',
  version: '1.0.0',
  category: 'connectivity',
  alsoIn: ['outputs'],
  description: 'Plays notes and sends knobs, pitch bend and program changes to MIDI synths and software.',
  icon: 'music',
  platforms: ['web', 'electron'],
  requires: ['midi'],
  inputs: [
    { id: 'note', type: 'number', label: 'Note', description: 'MIDI note, 0–127 (60 = middle C)', when: NOTE },
    { id: 'velocity', type: 'number', label: 'Velocity', description: '0–1 (0.8 when not wired)', when: NOTE },
    { id: 'trigger', type: 'trigger', label: 'Send', description: 'Plays the note for Length; for Program, sends it now', when: { messages: { in: ['note', 'program'] } } },
    { id: 'gate', type: 'boolean', label: 'Gate', description: 'Holds the note down while on', when: NOTE },
    { id: 'value', type: 'number', label: 'Value', description: '0–1, sent when it changes', when: { messages: { in: ['cc', 'pressure'] } } },
    { id: 'bend', type: 'number', label: 'Pitch Bend', description: '−1…1, sent when it changes', when: { messages: 'bend' } },
    { id: 'program', type: 'number', label: 'Program', description: '0–127, sent when it changes', when: { messages: 'program' } },
  ],
  outputs: [
    { id: 'connected', type: 'boolean', label: 'Connected', description: 'A matching device is plugged in' },
    { id: 'device', type: 'string', label: 'Sending to', description: "The device's name" },
  ],
  controls: [
    { id: 'device', type: 'select', label: 'Device', default: '', description: 'Which synth or app to send to; First MIDI output takes the first one', props: { deviceType: 'midi-output' } },
    { id: 'channel', type: 'number', label: 'Channel (0–15)', default: 0, props: { min: 0, max: 15, step: 1 } },
    {
      id: 'messages', type: 'select', label: 'Send', default: 'note', description: 'What to send',
      props: { options: [
        { value: 'note', label: 'Notes' },
        { value: 'cc', label: 'CC (knob or fader)' },
        { value: 'bend', label: 'Pitch Bend' },
        { value: 'program', label: 'Program change' },
        { value: 'pressure', label: 'Aftertouch' },
      ] },
    },
    { id: 'length', type: 'number', label: 'Length (ms)', default: 100, description: 'How long Send holds a note', when: NOTE, props: { min: 1, max: 60000, step: 1 } },
    { id: 'controller', type: 'number', label: 'CC Number', default: 1, description: '0–127 (1 = mod wheel, 7 = volume, 74 = brightness)', when: { messages: 'cc' }, props: { min: 0, max: 127, step: 1 } },
  ],
  tags: ['midi', 'output', 'send', 'synth', 'cc', 'notes', 'pitch bend', 'program change', 'aftertouch', 'midiout', 'noteout', 'ctlout', 'midi out chop', 'music', 'hardware'],
  info: {
    overview: 'Sends MIDI to synths, drum machines, lighting desks and other software. Notes play from Send (for Length) or are held while Gate is on; CC, pitch bend and aftertouch go out whenever their value changes; program changes when the number changes or on Send. Pick a Device, or send to the first one.',
    tips: [
      'A Step Sequencer or Euclidean into Send and a Scale Quantize into Note plays a hardware synth.',
      'An LFO into Value with Send set to CC sweeps a synth\'s filter (CC 74 on many synths).',
      'Channel is zero-based: 0 here is "Channel 1" on most hardware.',
      'Web MIDI is unavailable in Safari: use Chrome, Edge, Firefox or the desktop app.',
    ],
    pairsWith: ['midi-input', 'step-sequencer', 'scale-quantize', 'lfo', 'euclidean'],
  },
}

export default defineNode({ definition })
