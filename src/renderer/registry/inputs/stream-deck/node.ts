import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { chooseDeck } from '@/services/hardware/streamDeck'

const definition: NodeDefinition = {
  id: 'stream-deck',
  name: 'Stream Deck',
  version: '1.0.0',
  category: 'inputs',
  alsoIn: ['connectivity', 'outputs'],
  description: 'Elgato Stream Deck keys as triggers, with colours or an image shown on the keys.',
  icon: 'grid-3x3',
  platforms: ['web', 'electron'],
  requires: ['webHid'],
  inputs: [
    { id: 'colors', type: 'any', label: 'Key Colors', description: 'One colour for every key, or a list (one per key)' },
    { id: 'source', type: 'texture', label: 'Image', description: 'A picture spread across all the keys (replaces the colours)' },
  ],
  outputs: [
    { id: 'down', type: 'trigger', label: 'Key Down', description: 'Fires when any key is pressed' },
    { id: 'up', type: 'trigger', label: 'Key Up' },
    { id: 'key', type: 'number', label: 'Key', description: 'The last key pressed (0 is top left, row by row); -1 before any' },
    { id: 'pressed', type: 'array', label: 'Held Keys', description: 'One true/false per key' },
    { id: 'keys', type: 'number', label: 'Key Count' },
    { id: 'model', type: 'string', label: 'Model' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'choose', label: 'Choose Stream Deck…' }] },
      { widgets: [{ type: 'readout', bind: 'model', source: 'output', label: 'Deck' }] },
      { widgets: [{ type: 'readout', bind: 'key', source: 'output', label: 'Last key' }] },
    ],
  },
  tags: ['stream deck', 'elgato', 'buttons', 'keys', 'controller', 'macro', 'hid', 'show control', 'pads'],
  info: {
    overview:
      'Turns an Elgato Stream Deck into a control surface. Press Choose Stream Deck… once; after a reload, Play finds it again. Key down and Key up fire with each press, Key says which (0 is top left, counting along each row), and Held keys lists what is down now. Light the keys with Key colors, or wire an Image to spread a picture or a live visual across them. Needs Chrome, Edge or the desktop app.',
    tips: [
      'Key into Switch or Cue List makes each key fire a different cue.',
      'A Shader into Image turns the deck into a tiny screen (about 15 updates a second).',
      'Close the Elgato app first: only one program can use the deck at a time.',
    ],
    pairsWith: ['cue-list', 'switch', 'scene-morph', 'shader', 'counter'],
  },
}

export default defineNode({
  definition,
  actions: {
    choose: async (nodeId) => {
      const h = await chooseDeck(nodeId)
      return h ? `Using ${h.model} (${h.keys} keys)` : 'No Stream Deck chosen'
    },
  },
})
