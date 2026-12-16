import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { blankDeck, chooseDeck, deckFor, peekDeck, preloadStreamDeck, showColors, showPanel, takeEvents } from '@/services/hardware/streamDeck'
import { toColors } from '@/services/hardware/conduyt'
import { probeTexture } from '../../visual/probe'

/**
 * Per node: the last key pressed, when the panel image was last sent, and whether this run has
 * taken the deck's presses yet. Stop blanks the keys.
 */
export const streamDeckState = defineNodeState<{ key: number; sentAt: number; nodeId: string; listening: boolean }>({
  label: 'stream-deck',
  dispose: (s) => {
    const h = peekDeck(s.nodeId) // never reopens (deckFor would, for a node being deleted)
    if (h) blankDeck(h)
  },
})

/** The source texture as-is (the panel's size is set by the target). Exported for the native defs. */
export const PASS = `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  fragColor = texture2D(iChannel0, fragCoord / iResolution.xy);
}`

/** Panel images are sent at most this often (the deck's USB link is slow). */
const PANEL_INTERVAL = 1 / 15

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

const executor = (ctx: ExecutionContext) => {
  const s = streamDeckState.getOrCreate(ctx.nodeId, () => ({ key: -1, sentAt: -Infinity, nodeId: ctx.nodeId, listening: false }))
  preloadStreamDeck()
  const h = deckFor(ctx.nodeId)
  let down = false
  let up = false
  if (h) {
    // Presses made while stopped (or before this run first saw the deck) don't fire on Play.
    if (!s.listening) {
      s.listening = true
      takeEvents(h)
    }
    for (const e of takeEvents(h)) {
      if (e.down) {
        down = true
        s.key = e.key
      } else up = true
    }
    if (ctx.inputs.get('source') && h.panel) {
      // Read the image back at the panel's size (a frame or two late), then send it.
      const { data } = probeTexture(ctx, h.panel.width, h.panel.height, PASS)
      if (data && ctx.totalTime - s.sentAt >= PANEL_INTERVAL) {
        s.sentAt = ctx.totalTime
        const { width: w, height: hh } = h.panel
        const flipped = new Uint8Array(data.length)
        for (let y = 0; y < hh; y++) flipped.set(data.subarray((hh - 1 - y) * w * 4, (hh - y) * w * 4), y * w * 4) // GPU rows are bottom first
        showPanel(h, flipped)
      }
    } else if (ctx.inputs.get('colors') !== undefined) {
      showColors(h, toColors(ctx.inputs.get('colors')))
    }
  }
  return new Map<string, unknown>([
    ['down', down ? TRIGGER : 0],
    ['up', up ? TRIGGER : 0],
    ['key', s.key],
    ['pressed', h ? h.pressed.slice() : []],
    ['keys', h?.keys ?? 0],
    ['model', h ? h.model : 'choose a Stream Deck'],
    ['error', h?.error ?? ''],
  ])
}

export default defineNode({
  definition,
  executor,
  actions: {
    choose: async (nodeId) => {
      const h = await chooseDeck(nodeId)
      return h ? `Using ${h.model} (${h.keys} keys)` : 'No Stream Deck chosen'
    },
  },
})
