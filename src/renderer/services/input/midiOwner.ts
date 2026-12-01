/**
 * Which LATCH tab applies MIDI mappings (1.8.1 audit item 9). Every tab hears every MIDI message,
 * so two tabs with the flow open would both turn the mapped control and both save it. The tab you
 * used last owns them: a tab claims ownership when it gains focus, a tab that finds no owner when it
 * starts claims it, and a closing owner hands it on. Focus moving to an output window or another app
 * leaves the owner as it was, so an installation running with its output window in front keeps
 * its mappings.
 */
export type OwnerChannel = Pick<BroadcastChannel, 'postMessage' | 'onmessage' | 'close'>

/** `focus`: claimed because the tab gained focus (always wins); otherwise automatic. */
type Msg = { type: 'claim' | 'who' | 'release'; id: string; focus?: boolean }

export class MidiOwner {
  readonly id = Math.random().toString(36).slice(2, 10)
  /** The owning tab's id, or null while nobody has claimed. */
  owner: string | null = null
  private waiting: ReturnType<typeof setTimeout> | null = null
  /** This tab's current claim came from focus (not from finding nobody). */
  private focused = false

  constructor(
    private readonly channel: OwnerChannel | null,
    private readonly onChange: () => void = () => {},
  ) {
    if (!channel) {
      this.owner = this.id // no other tabs can be heard: this one applies them
      return
    }
    this.listen()
  }

  private listen(): void {
    if (this.channel) this.channel.onmessage = (e) => this.receive(e.data as Msg)
  }

  /** Back from the back/forward cache: listen again and find out who owns them now. */
  resume(): void {
    this.listen()
    this.set(null)
    this.focused = false
    this.start()
  }

  get mine(): boolean {
    return this.owner === this.id
  }

  /** Ask who owns the mappings; claim them if nobody answers. */
  start(waitMs = 250): void {
    if (!this.channel) return
    this.channel.postMessage({ type: 'who', id: this.id } satisfies Msg)
    this.waiting = setTimeout(() => {
      this.waiting = null
      if (this.owner === null) this.claim(false)
    }, waitMs)
  }

  /** Take the mappings: `focus` when the tab gained focus, false when it found nobody holding them. */
  claim(focus = true): void {
    this.focused = focus
    this.set(this.id)
    this.channel?.postMessage({ type: 'claim', id: this.id, focus } satisfies Msg)
  }

  /** This tab is closing: let the others take over. */
  release(): void {
    if (this.mine) this.channel?.postMessage({ type: 'release', id: this.id } satisfies Msg)
    this.stop()
  }

  stop(): void {
    if (this.waiting) clearTimeout(this.waiting)
    this.waiting = null
    if (this.channel) this.channel.onmessage = null
  }

  private set(owner: string | null): void {
    if (this.owner === owner) return
    this.owner = owner
    this.onChange()
  }

  private receive(m: Msg): void {
    if (!m || typeof m !== 'object' || typeof m.id !== 'string' || m.id === this.id) return
    if (m.type === 'claim') {
      // Focus wins. Two automatic claims crossing (tabs that both found nobody) settle the same way
      // in every tab, the higher id, so they never each decide the other has them.
      if (!m.focus && this.mine && (this.focused || this.id > m.id)) {
        this.channel?.postMessage({ type: 'claim', id: this.id, focus: this.focused } satisfies Msg)
        return
      }
      this.focused = false
      this.set(m.id)
    } else if (m.type === 'who' && this.mine) this.channel?.postMessage({ type: 'claim', id: this.id, focus: this.focused } satisfies Msg)
    else if (m.type === 'release' && this.owner === m.id) {
      this.set(null)
      // Whoever has focus takes it at once; otherwise the first to answer.
      if (typeof document !== 'undefined' && document.hasFocus()) this.claim()
      else this.start(50 + Math.random() * 150)
    }
  }
}
