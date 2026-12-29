import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { press, pressWhilePlaying, takePress } from '@/engine/nodePresses'

export const DEFAULT_NAME = 'latch-midi-{date}-{time}'

const definition: NodeDefinition = {
  id: 'midi-file-recorder',
  name: 'MIDI File Recorder',
  version: '1.0.0',
  category: 'connectivity',
  alsoIn: ['outputs'],
  description: 'Records what you play on a MIDI controller, or notes from the flow, to a MIDI file (.mid).',
  icon: 'disc',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'note', type: 'number', label: 'Note', description: 'A note from the flow, recorded while Gate is on (0–127)' },
    { id: 'velocity', type: 'number', label: 'Velocity', description: '0–1 (or 1–127); 0.8 when not wired' },
    { id: 'gate', type: 'boolean', label: 'Gate', description: 'Holds Note: on starts it, off ends it' },
    { id: 'record', type: 'trigger', label: 'Record' },
    { id: 'stop', type: 'trigger', label: 'Stop' },
  ],
  outputs: [
    { id: 'recording', type: 'boolean', label: 'Recording' },
    { id: 'seconds', type: 'number', label: 'Seconds' },
    { id: 'events', type: 'number', label: 'Events', description: 'Notes and controller moves recorded so far' },
    { id: 'file', type: 'string', label: 'File', description: 'The last file\'s name' },
    { id: 'done', type: 'trigger', label: 'Done', description: 'Fires when a take has been written' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    {
      id: 'source', type: 'select', label: 'Record', default: 'midi', description: 'A MIDI controller, or only the notes wired in',
      props: { options: [{ value: 'midi', label: 'MIDI input and wired notes' }, { value: 'wired', label: 'Wired notes only' }] },
    },
    { id: 'inDevice', type: 'select', label: 'From', default: '', description: 'Which MIDI device to record', when: { source: 'midi' }, props: { deviceType: 'midi-input' } },
    { id: 'bpm', type: 'number', label: 'BPM', default: 120, description: 'The tempo written in the file, so beats line up in a DAW', props: { min: 20, max: 300, step: 0.1 } },
    { id: 'filename', type: 'text', label: 'File Name', default: DEFAULT_NAME, description: '{date} and {time} are filled in; .mid is added' },
    { id: 'autoDownload', type: 'toggle', label: 'Auto-download', default: true, description: 'Save each take when it ends; off keeps it until you press Save' },
    { id: 'toAssets', type: 'toggle', label: 'Add to Assets', default: false, description: 'Also keep each take in the asset library (a MIDI File Player can then play it)' },
  ],
  ui: {
    rows: [
      {
        widgets: [
          { type: 'button', bind: 'record', label: 'Record' },
          { type: 'button', bind: 'stop', label: 'Stop' },
          { type: 'button', bind: 'save', label: 'Save' },
        ],
      },
      { widgets: [{ type: 'select', bind: 'source', label: 'Record' }] },
      { when: { source: 'midi' }, widgets: [{ type: 'select', bind: 'inDevice', label: 'From' }] },
      { widgets: [{ type: 'number', bind: 'bpm', label: 'BPM' }] },
      { widgets: [{ type: 'toggle', bind: 'toAssets', label: 'Add to Assets' }] },
      { surfaces: ['panel'], widgets: [{ type: 'text', bind: 'filename', label: 'File Name' }] },
      { surfaces: ['panel'], widgets: [{ type: 'toggle', bind: 'autoDownload', label: 'Auto-download' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['midi', 'midi file', '.mid', 'smf', 'record', 'recording', 'capture', 'export', 'sequencer', 'midi recorder', 'daw', 'performance'],
  info: {
    overview: 'Records a performance to a Standard MIDI File (.mid): what you play on a MIDI controller (notes, knobs, pitch bend, aftertouch), and notes from the flow through Note and Gate (a generative melody, a sequencer). Record and Stop with the buttons or triggers; the take is written when it ends (also on Stop of the flow, or deleting the node) and downloaded, kept for Save, or added to your assets. Open it in any DAW, or play it back with MIDI File Player.',
    tips: [
      'Wire a Melody Walk or Arpeggiator\'s Note and Gate in to keep a generative take you liked.',
      'Set BPM to the tempo you played at so the notes land on the DAW\'s grid.',
      'Add to assets, then pick the file in a MIDI File Player to loop what you just played.',
    ],
    pairsWith: ['midi-input', 'midi-file-player', 'melody-walk', 'arpeggiator', 'step-sequencer'],
  },
}

export default defineNode({
  definition,
  actions: {
    // Pressed while stopped, the take starts with Play.
    record: (nodeId) => {
      press(nodeId, 'record')
      return 'Recording: play, then Stop'
    },
    stop: (nodeId) => {
      takePress(nodeId, 'record')
      return pressWhilePlaying(nodeId, 'stop', 'Stopped', 'Not recording')
    },
    save: (nodeId) => pressWhilePlaying(nodeId, 'save', 'Saving the last take', 'Nothing to save: a take is kept while the flow plays'),
  },
})
