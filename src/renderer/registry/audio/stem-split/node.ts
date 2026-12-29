import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { press } from '@/engine/nodePresses'

/**
 * Split Stems (parity 7.2): a song split into drums, bass, other and vocals by htdemucs (MIT weights,
 * pinned by commit and checked by SHA-256), in the AI worker on onnxruntime: WebGPU where there is
 * one, WASM otherwise. The four stems play together from four audio outputs, to mix, effect or
 * analyse each on its own. Separation takes a while (minutes for a song on a laptop); Progress
 * counts it. The players and their outputs are the node's own, freed on Stop and delete.
 */
export const STEMS = ['drums', 'bass', 'other', 'vocals'] as const

const definition: NodeDefinition = {
  id: 'stem-split',
  name: 'Split Stems',
  version: '1.0.0',
  category: 'audio',
  description: 'Splits a song into drums, bass, other and vocals (htdemucs, on your machine) and plays them together',
  icon: 'split',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'url', type: 'string', label: 'URL', description: 'An audio file on the web; overrides the file' },
    { id: 'separate', type: 'trigger', label: 'Separate' },
    { id: 'play', type: 'trigger', label: 'Play' },
    { id: 'stop', type: 'trigger', label: 'Stop' },
  ],
  outputs: [
    ...STEMS.map((s) => ({ id: s, type: 'audio' as const, label: s[0].toUpperCase() + s.slice(1) })),
    { id: 'progress', type: 'number', label: 'Progress', description: '0 to 1 through the separation' },
    { id: 'ready', type: 'boolean', label: 'Ready' },
    { id: 'done', type: 'trigger', label: 'Done', description: 'Pulses when the stems are ready' },
    { id: 'speed', type: 'number', label: 'Speed', description: 'How many times faster than real time the last separation ran (above 1 is faster)' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    { id: 'file', type: 'asset-picker', label: 'Song', default: null, props: { assetType: 'audio', samples: 'audio' } },
    { id: 'url', type: 'text', label: 'or URL', default: '' },
    {
      id: 'quality', type: 'select', label: 'Quality', default: 'fast',
      description: 'Fast: 166 MB model, quicker. Best: 316 MB, cleaner edges, slower',
      props: { options: [{ value: 'fast', label: 'Fast' }, { value: 'best', label: 'Best' }] },
    },
    { id: 'autoPlay', type: 'toggle', label: 'Play When Ready', default: true },
    { id: 'loop', type: 'toggle', label: 'Loop', default: true },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'separate', label: 'Separate' }, { type: 'button', bind: 'play', label: 'Play' }, { type: 'button', bind: 'stop', label: 'Stop' }] },
      { widgets: [{ type: 'asset', bind: 'file', label: 'Song' }] },
      { widgets: [{ type: 'text', bind: 'url', label: 'or URL' }] },
      { widgets: [{ type: 'select', bind: 'quality', label: 'Quality' }] },
      { widgets: [{ type: 'toggle', bind: 'autoPlay', label: 'Play When Ready' }] },
      { widgets: [{ type: 'toggle', bind: 'loop', label: 'Loop' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['stems', 'stem separation', 'demucs', 'htdemucs', 'vocals', 'drums', 'bass', 'karaoke', 'remix', 'isolate', 'unmix', 'ai', 'audio'],
  info: {
    overview:
      "Splits a song into four stems, drums, bass, other (keys, guitars, the rest) and vocals, with Meta's htdemucs model running on your machine, then plays them together from four audio outputs. Mute the vocals for karaoke, put the drums through an effect, drive visuals from the bass alone. Pick a song from your library (or a URL) and press Separate: the model downloads once (166 MB, or 316 MB for Best), and a song takes a while (minutes on a laptop; Progress counts it, and Speed says how fast it went: above 1 is faster than real time). Songs up to 10 minutes.",
    tips: [
      'Wire Vocals and the rest into a Mixer to balance the stems live, or leave Vocals unwired for a karaoke track.',
      'Feed Drums into Beat Detect or an Audio Analyzer: it hears the beat without the rest of the band.',
      'Best takes longer and gives cleaner edges between instruments; try Fast first.',
    ],
    pairsWith: ['mixer', 'audio-output', 'beat-detect', 'audio-analyzer', 'record-audio'],
  },
}

export default defineNode({
  definition,
  actions: {
    separate: (nodeId) => press(nodeId, 'separate'),
    play: (nodeId) => press(nodeId, 'play'),
    stop: (nodeId) => press(nodeId, 'stop'),
  },
})
