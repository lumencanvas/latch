/**
 * Elgato Stream Decks for the vector stories: what `@elgato-stream-deck/webhid` gives the page,
 * scripted (tests/unit/vectors mock the library in with `lib`). A story plugs decks in, says what
 * the chooser picks and which decks the page may already open, presses keys and makes calls fail.
 *
 * The library hands out a new handle for a deck on each request or listing (numbered from 1 per
 * story); each handle hears its deck's keys from the moment a listener is added until it's closed.
 * A deck call is logged when made and settles when the fake next applies a frame's events, as a
 * USB write takes its time, so a chain of awaited calls goes one step a frame. While a node's
 * action runs (`acting`), which the stories' runner awaits before the frame, they settle at once.
 * A call on a closed handle fails (`CLOSED`), as WebHID refuses a closed device. How each call
 * that waited ended is logged (`deckSettled`), so the replay takes it from the recording.
 *
 * native/crates/latch-nodes/tests/common/decks.rs plays the decks back.
 */
import type { NetCall, NetEvent } from './vectorFormat'
import { bytesHash } from './fakeGfx'

interface Device {
  n: number
  model: string
  keys: number
  feedback: string
  panel: [number, number] | null
  /** The page may open it without asking (`getStreamDecks()` lists it). */
  allowed: boolean
}

type Listener = (c: unknown) => void

/** What a call on a closed handle fails with. */
export const CLOSED = 'the deck is closed'

/** One handle the library gave out. */
class Handle {
  closed = false
  readonly listeners: Record<string, Listener[]> = {}
  readonly PRODUCT_NAME: string
  readonly CONTROLS: Array<{ type: 'button'; index: number; feedbackType: string }>

  constructor(readonly m: number, readonly device: Device, private readonly decks: FakeDecks) {
    this.PRODUCT_NAME = device.model
    this.CONTROLS = Array.from({ length: device.keys }, (_, index) => ({ type: 'button' as const, index, feedbackType: device.feedback }))
  }

  calculateFillPanelDimensions(): { width: number; height: number } | null {
    return this.device.panel ? { width: this.device.panel[0], height: this.device.panel[1] } : null
  }

  on(ev: string, fn: Listener): void {
    ;(this.listeners[ev] ??= []).push(fn)
  }

  emit(ev: string, c: unknown): void {
    if (this.closed) return
    for (const fn of this.listeners[ev] ?? []) fn(c)
  }

  fillKeyColor(key: number, r: number, g: number, b: number): Promise<void> {
    return this.decks.call(['deckKeyColor', this.m, key, r, g, b], this.closed)
  }

  fillPanelBuffer(rgba: Uint8Array, _opts?: unknown): Promise<void> {
    return this.decks.call(['deckPanel', this.m, rgba.length, bytesHash(rgba)], this.closed)
  }

  clearPanel(): Promise<void> {
    return this.decks.call(['deckClear', this.m], this.closed)
  }

  close(): Promise<void> {
    const was = this.closed
    this.closed = true
    return this.decks.call(['deckClose', this.m], was)
  }
}

export class FakeDecks {
  private devices: Device[] = []
  private handles: Handle[] = []
  /** The deck the chooser picks next; null cancels it. */
  private pick: number | null = null
  /** Deck calls made from now fail with this message. */
  private failing: string | null = null
  /** Calls waiting for the next frame's events. */
  private waiting: Array<{ fail: string | null; resolve: () => void; reject: (e: Error) => void }> = []
  /** A node's action is running (the runner awaits it before the frame). */
  acting = false

  constructor(private readonly log: (call: NetCall) => void) {}

  /** The library as the page imports it. */
  readonly lib = {
    requestStreamDecks: async (): Promise<Handle[]> => {
      this.log(['deckRequest'])
      const d = this.pick === null ? undefined : this.device(this.pick)
      if (!d) return []
      d.allowed = true
      return [this.handle(d)]
    },
    getStreamDecks: (): Promise<Handle[]> => {
      this.log(['deckList'])
      const found = this.devices.filter((d) => d.allowed).map((d) => this.handle(d))
      return this.settle(null).then(() => found)
    },
  }

  private handle(d: Device): Handle {
    const h = new Handle(this.handles.length + 1, d, this)
    this.handles.push(h)
    return h
  }

  private device(n: number): Device {
    const d = this.devices.find((x) => x.n === n)
    if (!d) throw new Error(`story: no Stream Deck ${n} plugged in`)
    return d
  }

  /** A deck call: logged now, settling as the module comment says; on a closed handle it fails. */
  call(call: NetCall, closed: boolean): Promise<void> {
    this.log(call)
    return this.settle(closed ? CLOSED : this.failing)
  }

  private settle(fail: string | null): Promise<void> {
    if (this.acting) return fail === null ? Promise.resolve() : Promise.reject(new Error(fail))
    return new Promise((resolve, reject) => this.waiting.push({ fail, resolve, reject }))
  }

  /**
   * What settles before the frame: every call made before it, in order (`await`s run between),
   * each with how it ends (the error's message, or null), which the recording logs.
   */
  takeWaiting(): Array<{ fail: string | null; settle: () => void }> {
    return this.waiting.splice(0).map((w) => ({ fail: w.fail, settle: () => (w.fail === null ? w.resolve() : w.reject(new Error(w.fail))) }))
  }

  /** A deck script event; false for any other event. Each is also the replay's to apply. */
  script(e: NetEvent): boolean {
    if ('deckPlug' in e) {
      const s = e.deckPlug
      const panel = s.panel === undefined ? ([360, 216] as [number, number]) : s.panel
      this.devices.push({ n: this.devices.length + 1, model: s.model ?? 'Stream Deck MK.2', keys: s.keys ?? 15, feedback: s.feedback ?? 'lcd', panel, allowed: false })
    } else if ('deckAllow' in e) this.device(e.deckAllow).allowed = true
    else if ('deckPick' in e) this.pick = e.deckPick
    else if ('deckFail' in e) this.failing = e.deckFail
    else if ('deckKey' in e) {
      const d = this.device(e.deck ?? 1)
      for (const h of this.handles) if (h.device === d) h.emit(e.up ? 'up' : 'down', { type: 'button', index: e.deckKey })
    } else if ('deckError' in e) {
      const d = this.device(e.deck ?? 1)
      for (const h of this.handles) if (h.device === d) h.emit('error', new Error(e.deckError))
    } else return false
    return true
  }

  reset(): void {
    this.devices = []
    this.handles = []
    this.pick = null
    this.failing = null
    this.waiting = []
    this.acting = false
  }
}
