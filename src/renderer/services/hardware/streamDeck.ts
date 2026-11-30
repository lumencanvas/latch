/**
 * Elgato Stream Deck (node parity plan, 4.7) through @elgato-stream-deck/webhid, loaded lazily.
 * The deck is chosen from the node's button (WebHID needs a click; the desktop app shows its own
 * HID chooser) and kept open for the session; after a reload, Play reopens a deck this site was
 * already allowed (when there is exactly one). Key presses are queued between frames; key colours
 * and images are sent only when they change, at most one panel update at a time.
 */
import { defineLifecycle } from '@/engine/nodeState'
import { flowOfNode, resourceAlive, resourceKey, resourceKeyAsync } from '@/services/flowOfNode'

type Lib = typeof import('@elgato-stream-deck/webhid')
type Deck = Awaited<ReturnType<Lib['requestStreamDecks']>>[number]

export interface DeckHandle {
  deck: Deck
  model: string
  keys: number
  /** Keys with a screen or a light (some models, like the Pedal, have none). */
  canShow: boolean
  panel: { width: number; height: number } | null
  pressed: boolean[]
  /** Presses and releases since the node last looked: key index, +1 down / -1 up. */
  events: Array<{ key: number; down: boolean }>
  error: string | null
  sent: string
  busy: boolean
}

/** Open decks by flow + node (see flowOfNode.ts). */
const decks = new Map<string, DeckHandle>()
let lib: Promise<Lib> | null = null
const load = () => (lib ??= import('@elgato-stream-deck/webhid'))

/** Load the library ahead of the first click (the HID chooser needs the click's activation). */
export function preloadStreamDeck(): void {
  void load().catch(() => { lib = null })
}

function wrap(deck: Deck): DeckHandle {
  const buttons = deck.CONTROLS.filter((c) => c.type === 'button') as Array<{ index: number; feedbackType: string }>
  const keys = buttons.length ? Math.max(...buttons.map((b) => b.index)) + 1 : 0
  const panel = deck.calculateFillPanelDimensions() ?? null
  const h: DeckHandle = {
    deck, model: deck.PRODUCT_NAME, keys, canShow: buttons.some((b) => b.feedbackType !== 'none'), panel,
    pressed: new Array(keys).fill(false), events: [], error: null, sent: '', busy: false,
  }
  deck.on('down', (c) => {
    if (c.type !== 'button') return
    h.pressed[c.index] = true
    h.events.push({ key: c.index, down: true })
    if (h.events.length > 64) h.events.shift()
  })
  deck.on('up', (c) => {
    if (c.type !== 'button') return
    h.pressed[c.index] = false
    h.events.push({ key: c.index, down: false })
    if (h.events.length > 64) h.events.shift()
  })
  deck.on('error', (e) => { h.error = String((e as Error)?.message ?? e) })
  return h
}

async function adopt(key: string, deck: Deck): Promise<DeckHandle> {
  const old = decks.get(key)
  if (old && old.deck !== deck) await old.deck.close().catch(() => {})
  const h = wrap(deck)
  decks.set(key, h)
  await deck.clearPanel().catch(() => {})
  return h
}

/**
 * Which node last chose a deck (flow id + node id, kept across reloads): after a reload only that
 * node may reopen the already-allowed deck without a click, not whichever Stream Deck node runs
 * first (which could be in a flow you just imported).
 */
const OWNER_KEY = 'latch:stream-deck-owner'
const ownerId = (nodeId: string) => `${flowOfNode(nodeId) ?? ''}:${nodeId}`
function readOwner(): string | null {
  try { return localStorage.getItem(OWNER_KEY) } catch { return null }
}
function writeOwner(id: string): void {
  try { localStorage.setItem(OWNER_KEY, id) } catch { /* private mode */ }
}

/** Ask for a deck (call inside a click). Null when cancelled. */
export async function chooseDeck(nodeId: string): Promise<DeckHandle | null> {
  const key = await resourceKeyAsync(nodeId)
  if (!key) throw new Error("this node isn't in a flow")
  const { requestStreamDecks } = await load()
  const found = await requestStreamDecks()
  if (!found.length) return null
  writeOwner(ownerId(nodeId))
  return adopt(key, found[0])
}

/** The node's open deck, if any; never opens one (for Stop and delete). */
export function peekDeck(nodeId: string): DeckHandle | null {
  const key = resourceKey(nodeId)
  return (key && decks.get(key)) || null
}

let reopening = false
let lastReopen = -Infinity
/** How often to look for an already-allowed deck when none is open (not every frame). */
export const REOPEN_INTERVAL_MS = 3000

/** The node's deck; after a reload, reopens the one deck this site may already use. */
export function deckFor(nodeId: string): DeckHandle | null {
  const key = resourceKey(nodeId)
  if (!key) return null
  const h = decks.get(key)
  if (h) return h
  const hid = (navigator as Navigator & { hid?: unknown }).hid
  const now = performance.now()
  // Only while no deck is open in this session at all: the library hands back new wrappers on each
  // call, so a deck another node already uses can't be told apart from a free one.
  if (!reopening && hid && decks.size === 0 && readOwner() === ownerId(nodeId) && now - lastReopen >= REOPEN_INTERVAL_MS) {
    reopening = true
    lastReopen = now
    void load()
      .then(async ({ getStreamDecks }) => {
        const found = await getStreamDecks()
        if (found.length === 1 && decks.size === 0 && resourceAlive(key)) await adopt(key, found[0])
        else for (const d of found) await d.close().catch(() => {})
      })
      .catch(() => {})
      .finally(() => { reopening = false })
  }
  return null
}

/** One colour per key (or one for all): sent when it changes. */
export function showColors(h: DeckHandle, colors: Array<[number, number, number]>): void {
  if (!h.canShow || h.busy || !colors.length) return
  const per = Array.from({ length: h.keys }, (_, i) => colors[i] ?? colors[colors.length - 1])
  const key = JSON.stringify(per)
  if (key === h.sent) return
  h.sent = key
  h.busy = true
  void (async () => {
    try {
      for (let i = 0; i < h.keys; i++) await h.deck.fillKeyColor(i, ...per[i])
    } catch (e) {
      h.error = String((e as Error)?.message ?? e)
    } finally {
      h.busy = false
    }
  })()
}

/** A whole-panel image (RGBA, top row first) spread across the keys. */
export function showPanel(h: DeckHandle, rgba: Uint8Array): void {
  if (!h.canShow || !h.panel || h.busy) return
  h.busy = true
  h.sent = ''
  void h.deck.fillPanelBuffer(rgba, { format: 'rgba' }).catch((e) => { h.error = String((e as Error)?.message ?? e) }).finally(() => { h.busy = false })
}

/** Blank the keys (Stop). */
export function blankDeck(h: DeckHandle): void {
  h.sent = ''
  void h.deck.clearPanel().catch(() => {})
}

/** Take the presses since last time. */
export function takeEvents(h: DeckHandle): Array<{ key: number; down: boolean }> {
  return h.events.splice(0)
}

defineLifecycle({
  label: 'stream-deck',
  gc: () => {
    for (const [key, h] of [...decks]) {
      if (resourceAlive(key)) continue
      void h.deck.close().catch(() => {})
      decks.delete(key)
    }
  },
})

/** Test seam. */
export function __resetDecksForTest(): void {
  decks.clear()
  lib = null
  reopening = false
  lastReopen = -Infinity
}
