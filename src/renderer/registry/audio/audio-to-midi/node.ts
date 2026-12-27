import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { press } from '@/engine/nodePresses'

const definition: NodeDefinition = {
  id: 'audio-to-midi',
  name: 'Audio to MIDI',
  version: '1.0.0',
  category: 'audio',
  alsoIn: ['ai'],
  description: 'Hears the notes (and drum hits) in a recording and writes them as MIDI, on your machine',
  icon: 'file-music',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'url', type: 'string', label: 'URL', description: 'An audio file on the web; overrides the file' },
    { id: 'convert', type: 'trigger', label: 'Convert' },
    { id: 'save', type: 'trigger', label: 'Save', description: 'Download the last .mid' },
  ],
  outputs: [
    { id: 'notes', type: 'array', label: 'Notes', description: 'Each note: time and duration in seconds, note (60 = middle C), velocity 0–1' },
    { id: 'drums', type: 'array', label: 'Drums', description: 'Each hit, as Notes, with drum: kick, snare, hat or tom' },
    { id: 'file', type: 'string', label: 'File', description: 'The .mid in your files (into MIDI File Player\'s File)' },
    { id: 'bpm', type: 'number', label: 'BPM', description: 'The tempo found (or the one you set)' },
    { id: 'progress', type: 'number', label: 'Progress' },
    { id: 'done', type: 'trigger', label: 'Done' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    { id: 'file', type: 'asset-picker', label: 'Recording', default: null, props: { assetType: 'audio', samples: 'audio' } },
    { id: 'url', type: 'text', label: 'or URL', default: '' },
    {
      id: 'listen', type: 'select', label: 'Listen for', default: 'notes',
      props: { options: [{ value: 'notes', label: 'Notes' }, { value: 'drums', label: 'Drums' }, { value: 'both', label: 'Both' }] },
    },
    {
      id: 'detail', type: 'select', label: 'Detail', default: 'normal',
      description: 'Tight keeps only clear notes; Loose catches quiet and quick ones (and more mistakes)',
      props: { options: [{ value: 'tight', label: 'Tight' }, { value: 'normal', label: 'Normal' }, { value: 'loose', label: 'Loose' }] },
    },
    { id: 'tempo', type: 'number', label: 'Tempo', default: 0, description: 'BPM for the file\'s grid; 0 finds it', props: { min: 0, max: 300, step: 1 } },
    { id: 'toAssets', type: 'toggle', label: 'Add to My Files', default: true },
    { id: 'autoDownload', type: 'toggle', label: 'Download', default: false },
    { id: 'name', type: 'text', label: 'File Name', default: '' },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'convert', label: 'Convert' }, { type: 'button', bind: 'save', label: 'Save' }] },
      { widgets: [{ type: 'asset', bind: 'file', label: 'Recording' }] },
      { widgets: [{ type: 'text', bind: 'url', label: 'or URL' }] },
      { widgets: [{ type: 'select', bind: 'listen', label: 'Listen for' }] },
      { widgets: [{ type: 'select', bind: 'detail', label: 'Detail' }] },
      { surfaces: ['panel'], widgets: [{ type: 'number', bind: 'tempo', label: 'Tempo' }] },
      { surfaces: ['panel'], inline: true, widgets: [{ type: 'toggle', bind: 'toAssets', label: 'Add to My Files' }, { type: 'toggle', bind: 'autoDownload', label: 'Download' }] },
      { surfaces: ['panel'], widgets: [{ type: 'text', bind: 'name', label: 'File Name' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['audio to midi', 'transcribe', 'transcription', 'basic pitch', 'pitch', 'notes', 'melody', 'drums', 'midi', 'convert', 'ai', 'music'],
  info: {
    overview:
      "Listens to a recording and writes down what it hears as MIDI: the notes (Spotify's Basic Pitch, running on your machine; a 230 KB model fetched once), the drum hits (kick, snare, hat), or both, with the tempo. Pick a recording (or a URL) and press Convert. The notes come out as an array and as a .mid file, added to your files (File goes straight into MIDI File Player) or downloaded. Works best on one instrument at a time: run a song through Split Stems first and save a stem, or record a part with Audio Player.",
    tips: [
      'Wire File into MIDI File Player and press its Play: hear the notes on a synth, or send them to a MIDI device.',
      'Listen for Drums on a drum part (Split Stems\' Drums, saved): on other sounds it hears hits in every attack.',
      'Hummed or sung melodies work: set Detail to Tight to skip breaths and slides.',
      'Set Tempo when you know it: the .mid lines up with your DAW\'s grid.',
    ],
    pairsWith: ['midi-file-player', 'stem-split', 'audio-player', 'synth', 'midi-output'],
  },
}

export default defineNode({
  definition,
  actions: {
    convert: (nodeId) => press(nodeId, 'convert'),
    save: (nodeId) => press(nodeId, 'save'),
  },
})
