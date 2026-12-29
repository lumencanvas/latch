import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import {
  blankDeck,
  deckFor,
  peekDeck,
  preloadStreamDeck,
  showColors,
  showPanel,
  takeEvents,
} from '@/services/hardware/streamDeck'
import { toColors } from '@/services/hardware/conduyt'
import { probeTexture } from '../../shared/visual/probe'
import declaration from '@/registry/inputs/stream-deck/node'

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

export default defineNode({ ...declaration, executor })
