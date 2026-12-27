import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

// Which messages' outputs show (the node reads them all either way).
const WITH_BEND = { messages: { in: ['bend', 'all'] } }
const WITH_PROGRAM = { messages: { in: ['program', 'all'] } }
const WITH_PRESSURE = { messages: { in: ['pressure', 'all'] } }
const ALL = { messages: 'all' }

const definition: NodeDefinition = {
  id: 'midi-input',
  name: 'MIDI Input',
  version: '1.0.0',
  category: 'inputs',
  alsoIn: ['connectivity'],
  description: 'Notes, knobs and more from MIDI keyboards and controllers.',
  icon: 'music',
  platforms: ['web', 'electron'],
  requires: ['midi'],
  inputs: [],
  outputs: [
    { id: 'note', type: 'number', label: 'Note', description: 'The last note played (60 = middle C)' },
    { id: 'velocity', type: 'number', label: 'Velocity', description: '0–1; 0 once the note is released' },
    { id: 'noteOn', type: 'boolean', label: 'Note On', description: 'On while any note is held' },
    { id: 'hit', type: 'trigger', label: 'Note Hit', description: 'Fires for every note played' },
    { id: 'cc', type: 'number', label: 'CC Number', description: 'The last knob or fader moved' },
    { id: 'ccValue', type: 'number', label: 'CC Value', description: '0–1' },
    { id: 'bend', type: 'number', label: 'Pitch Bend', description: '−1…1, 0 at rest', when: WITH_BEND },
    { id: 'program', type: 'number', label: 'Program', description: 'The last program change, 0–127', when: WITH_PROGRAM },
    { id: 'pressure', type: 'number', label: 'Pressure', description: 'Aftertouch, 0–1', when: WITH_PRESSURE },
    { id: 'held', type: 'array', label: 'Held Notes', description: 'Every note held now, lowest first', when: ALL },
    { id: 'channel', type: 'number', label: 'Channel', description: 'Of the last message, 0–15', when: ALL },
    { id: 'message', type: 'data', label: 'Message', description: 'The last message: { type, channel, … }', when: ALL },
    { id: 'connected', type: 'boolean', label: 'Connected', description: 'A matching device is plugged in' },
  ],
  controls: [
    { id: 'enabled', type: 'toggle', label: 'Enabled', default: true },
    { id: 'device', type: 'select', label: 'Device', default: '', description: 'Which controller to listen to; All MIDI inputs listens to every one', props: { deviceType: 'midi-input' } },
    { id: 'channel', type: 'number', label: 'Channel (0–15, -1 = all)', default: -1, props: { min: -1, max: 15, step: 1 } },
    {
      id: 'messages', type: 'select', label: 'Messages', default: 'notes', description: 'Which outputs show (beyond notes and CC)',
      props: { options: [
        { value: 'notes', label: 'Notes and CC' },
        { value: 'bend', label: '+ Pitch bend' },
        { value: 'program', label: '+ Program change' },
        { value: 'pressure', label: '+ Aftertouch' },
        { value: 'all', label: 'Everything' },
      ] },
    },
  ],
  tags: ['midi', 'input', 'controller', 'keyboard', 'cc', 'notes', 'pitch bend', 'aftertouch', 'program change', 'midiin', 'notein', 'ctlin', 'midi in chop', 'music', 'hardware'],
  info: {
    overview: 'Receives MIDI from keyboards, pad controllers, knob boxes and other software. Notes give Note, Velocity, Note On and a Note hit trigger; knobs and faders give CC Number and CC Value. Messages adds pitch bend, program change, aftertouch or everything. Pick a Device to listen to one controller, or listen to them all.',
    tips: [
      'Note hit into an Envelope or a Sampler plays a sound per key; Velocity scales how loud.',
      'CC Value into a Map Range drives any control; turn one knob and watch CC Number to see which it is.',
      'Channel is zero-based (0 = "Channel 1" on most hardware); -1 listens to all.',
      'Web MIDI is unavailable in Safari: use Chrome, Edge, Firefox or the desktop app.',
    ],
    pairsWith: ['midi-output', 'map-range', 'envelope', 'audio-player', 'bellows-instrument'],
  },
}

export default defineNode({ definition })
