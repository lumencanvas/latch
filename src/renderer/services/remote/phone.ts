/**
 * The phone's side of a phone remote: joins the computer whose link it was opened with, and stays
 * joined. If the computer goes quiet it asks again, with the token that lets it straight back in.
 */
import { joinSeal, newHalf, roomOf, type Channel } from './keys'
import { Pipe } from './pipe'
import type { Relay } from './relay'
import { addresses, AWAY_MS, BEAT_MS, type Answer, type Ask, type FromComputer, type FromPhone } from './protocol'

export type PhoneState =
  /** Looking for the computer. */
  | { at: 'joining' }
  /** The person at the computer is being asked; the same code shows there. */
  | { at: 'waiting'; code: string }
  | { at: 'in' }
  /** Was in, and the computer has gone quiet. */
  | { at: 'lost' }
  /** Told no, or the remote was turned off. */
  | { at: 'out' }

export interface PhoneOptions {
  secret: Uint8Array<ArrayBuffer>
  relay: Relay
  name: string
  changed: (state: PhoneState) => void
  take: (m: FromComputer) => void
  /** Where the token that lets this phone back in is kept while its tab lives. */
  token: { get(): string | undefined; set(token: string): void }
  /** Tests: shorter waits. */
  askEvery?: number
}

const ASK_MS = 1500

export class RemoteClient {
  private pipe: Pipe | null = null
  private state: PhoneState = { at: 'joining' }
  private stops: Array<() => void> = []
  private timers: Array<ReturnType<typeof setInterval>> = []
  private stopAsking: (() => void) | null = null
  private room = ''
  private wasIn = false
  private stopped = false

  constructor(private readonly o: PhoneOptions) {}

  async start(): Promise<void> {
    this.room = await roomOf(this.o.secret)
    if (this.stopped) return
    this.timers.push(setInterval(() => {
      this.pipe?.beat()
      if (this.pipe && Date.now() - this.pipe.heardAt > AWAY_MS) void this.ask()
    }, BEAT_MS))
    await this.ask()
  }

  put(key: string | null, m: FromPhone): void {
    if (this.state.at === 'in') this.pipe?.put(key, m)
  }

  /** Ask again, after being told no or finding the remote off. */
  again(): void {
    void this.ask()
  }

  /** The page is going away or being put to sleep: let go of what's held, and say so. */
  async leave(): Promise<void> {
    this.pipe?.put(null, { t: 'bye' } satisfies FromPhone)
    await this.pipe?.flushed()
  }

  /** The page is back in view: say so now, rather than at the next beat. */
  wake(): void {
    this.o.relay.retry()
    this.pipe?.beat()
  }

  stop(): void {
    this.stopped = true
    this.stopAsking?.()
    for (const t of this.timers) clearInterval(t)
    for (const s of this.stops) s()
    this.pipe?.close()
  }

  private go(state: PhoneState): void {
    this.state = state
    this.o.changed(state)
  }

  private leavePipe(): void {
    this.pipe?.close()
    this.pipe = null
    for (const s of this.stops.splice(0)) s()
  }

  /** Ask to join, until the computer answers: it may not be there yet, and either message may be lost. */
  private async ask(): Promise<void> {
    this.stopAsking?.()
    this.leavePipe()
    this.go({ at: this.wasIn ? 'lost' : 'joining' })
    let asking = true
    this.stopAsking = () => { asking = false }
    const [half, join] = await Promise.all([newHalf(), joinSeal(this.o.secret)])
    if (!asking || this.stopped) return
    const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')
    this.stops.push(this.o.relay.listen(addresses.answer(this.room, id), (bytes) => {
      void join.open(bytes).then(async (a) => {
        const channel = await half.finish((a as Answer).key, this.o.secret, 'phone')
        if (!asking || this.stopped) return
        this.stopAsking?.()
        this.join(channel, id)
      }).catch(() => {}) // not an answer: keep asking
    }))
    const send = async () => {
      const bytes = await join.seal({ id, key: half.publicKey, name: this.o.name } satisfies Ask)
      if (!asking || this.stopped) return
      this.o.relay.send(addresses.ask(this.room), bytes)
      setTimeout(() => void send(), this.o.askEvery ?? ASK_MS)
    }
    void send()
  }

  private join(channel: Channel, id: string): void {
    const pipe = new Pipe({
      channel,
      send: (bytes) => this.o.relay.send(addresses.up(this.room, id), bytes),
      take: (m) => {
        if (this.pipe === pipe) this.taken(m as FromComputer, channel.code)
      },
    })
    this.pipe = pipe
    this.stops.push(this.o.relay.listen(addresses.down(this.room, id), (bytes) => void pipe.receive(bytes)))
    pipe.put(null, { t: 'hello', token: this.o.token.get() } satisfies FromPhone)
  }

  private taken(m: FromComputer, code: string): void {
    if (m.t !== 'state') return this.o.take(m)
    if (m.state === 'waiting') return this.go({ at: 'waiting', code })
    if (m.state === 'in') {
      this.wasIn = true
      if (m.token) this.o.token.set(m.token)
      return this.go({ at: 'in' })
    }
    this.stopAsking?.()
    this.wasIn = false
    void this.pipe?.flushed().then(() => this.leavePipe())
    this.go({ at: 'out' })
  }
}
