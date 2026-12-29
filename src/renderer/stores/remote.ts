/**
 * Phone Remote on the computer: whether it's on, its link, and the phones (services/remote). It
 * stays on in every view until it's turned off or the page closes; each time it's turned on the
 * link is a new one, so an old code lets nobody in.
 */
import { defineStore } from 'pinia'
import type { RemoteHost, RemotePhone } from '@/services/remote/host'
import { linkFragment, newSecret } from '@/services/remote/keys'
import { RELAY_URL } from '@/services/remote/protocol'
import { playerOrigin } from '@/services/player/share'
import { REMOTE_PATH } from '@/remote/route'

interface RemoteState {
  on: boolean
  /** Reached the relay. */
  online: boolean
  /** What a phone opens: whoever has it can ask to join. */
  link: string
  phones: RemotePhone[]
  /** Let phones in without asking. */
  open: boolean
  /** The Phone Remote dialog is up; it asks about phones itself. */
  dialog: boolean
}

let host: RemoteHost | null = null
/** Which turning-on this is: one still loading when it's turned off again must not start. */
let turn = 0

const off = (): Omit<RemoteState, 'dialog'> => ({ on: false, online: false, link: '', phones: [], open: false })

export const useRemoteStore = defineStore('remote', {
  state: (): RemoteState => ({ ...off(), dialog: false }),

  getters: {
    asking: (state) => state.phones.filter((p) => p.state === 'asking'),
    joined: (state) => state.phones.filter((p) => p.state !== 'asking'),
  },

  actions: {
    /** Turn it on. `play` starts and stops the flow, as the app's own button does. */
    async start(play: (on: boolean) => void): Promise<void> {
      if (this.on) return
      const mine = ++turn
      const secret = newSecret()
      this.on = true
      this.link = `${playerOrigin()}${REMOTE_PATH}#${linkFragment(secret)}`
      const [{ RemoteHost }, { openRelay }] = await Promise.all([import('@/services/remote/host'), import('@/services/remote/relay')])
      if (turn !== mine) return
      const relay = openRelay(RELAY_URL, (up) => { if (turn === mine) this.online = up })
      host = new RemoteHost({
        secret, relay, play,
        open: () => this.open,
        changed: (phones) => { if (turn === mine) this.phones = phones },
      })
      await host.start()
    },

    async stop(): Promise<void> {
      turn++
      const was = host
      host = null
      Object.assign(this, off())
      await was?.stop()
    },

    allow(id: string): void {
      host?.allow(id)
    },

    /** Say no to a phone, or put one out. */
    remove(id: string): void {
      host?.remove(id)
    },

    setOpen(open: boolean): void {
      this.open = open
      if (open) host?.allowAll()
    },
  },
})
