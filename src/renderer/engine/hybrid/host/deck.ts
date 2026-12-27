/**
 * Stream Decks for the Rust nodes. The app's service holds each node's deck: its button chooses
 * one, whether the flow plays or not, and the service opens it again after a reload and closes it
 * when the node goes. The nodes hear its keys and light them.
 */
import { deckFor, preloadStreamDeck, takeEvents, type DeckHandle } from '@/services/hardware/streamDeck'
import { Tickets } from './tickets'

interface DeckInfo {
  handle: number
  model: string
  /** Each button's index, and whether it shows anything. */
  buttons: Array<[number, boolean]>
  panel: [number, number] | null
}

type DeckEvent = { key: number; down: boolean } | { failed: string }

const messageOf = (e: unknown): string => String((e as Error)?.message ?? e)

export class DeckHost {
  private readonly numbers = new WeakMap<DeckHandle, number>()
  private readonly decks = new Map<number, { deck: DeckHandle; told: string | null }>()
  private readonly calls = new Tickets<{ failed?: string }>()
  private made = 0

  /** `arrived`: a call ended, so the next key's needn't wait for the next frame. */
  constructor(private readonly arrived: () => void) {}

  supported(): boolean {
    return 'hid' in navigator
  }

  held(node: string): DeckInfo | null {
    preloadStreamDeck()
    const h = deckFor(node)
    if (!h) return null
    let handle = this.numbers.get(h)
    if (handle === undefined) {
      this.numbers.set(h, (handle = ++this.made))
      this.decks.set(handle, { deck: h, told: null })
    }
    const buttons = h.deck.CONTROLS.filter((c) => c.type === 'button').map((b): [number, boolean] => [b.index, b.feedbackType !== 'none'])
    return { handle, model: h.model, buttons, panel: h.panel && [h.panel.width, h.panel.height] }
  }

  events(handle: number): DeckEvent[] {
    const held = this.decks.get(handle)
    if (!held) return []
    const { deck, told } = held
    const events: DeckEvent[] = takeEvents(deck)
    if (deck.error !== null && deck.error !== told) {
      held.told = deck.error
      events.push({ failed: deck.error })
    }
    return events
  }

  fillKey(handle: number, key: number, r: number, g: number, b: number): number {
    return this.call(handle, ({ deck }) => deck.fillKeyColor(key as 0, r, g, b))
  }

  fillPanel(handle: number, rgba: Uint8Array): number {
    return this.call(handle, ({ deck }) => deck.fillPanelBuffer(rgba, { format: 'rgba' }))
  }

  clear(handle: number): number {
    return this.call(handle, ({ deck }) => deck.clearPanel())
  }

  done(ticket: number): { failed?: string } | undefined {
    return this.calls.take(ticket)
  }

  private call(handle: number, work: (h: DeckHandle) => Promise<void>): number {
    const held = this.decks.get(handle)
    if (!held) return this.calls.start(Promise.resolve({ failed: 'The device is closed' }))
    const ended = work(held.deck).then(() => ({}), (e: unknown) => ({ failed: messageOf(e) }))
    const ticket = this.calls.start(ended)
    // After the ticket has its answer.
    void ended.then(() => this.arrived())
    return ticket
  }
}
