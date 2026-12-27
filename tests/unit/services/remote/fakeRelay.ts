/** The relay in memory: every connection hears what's sent to the addresses it listens to. */
import type { Relay } from '@/services/remote/relay'

type Bytes = Uint8Array<ArrayBuffer>

export interface FakeRelay {
  connect(): Relay
  /** Everything that crossed it, as anyone listening to all of it would see. */
  seen: Array<{ address: string; bytes: Bytes }>
  /** What happens to a message: the delays of the copies that arrive. */
  way: (address: string) => number[]
}

export function fakeRelay(): FakeRelay {
  const all = new Set<Array<{ pattern: string; heard: (b: Bytes, a: string) => void }>>()
  const matches = (pattern: string, address: string) => {
    const [p, a] = [pattern.split('/'), address.split('/')]
    return p.length === a.length && p.every((s, i) => s === '*' || s === a[i])
  }
  const relay: FakeRelay = {
    seen: [],
    way: () => [0],
    connect() {
      const mine: Array<{ pattern: string; heard: (b: Bytes, a: string) => void }> = []
      all.add(mine)
      return {
        send(address, bytes) {
          relay.seen.push({ address, bytes })
          for (const ms of relay.way(address)) {
            setTimeout(() => {
              for (const ls of all) for (const l of [...ls]) if (matches(l.pattern, address)) l.heard(bytes.slice(), address)
            }, ms)
          }
        },
        listen(pattern, heard) {
          const l = { pattern, heard }
          mine.push(l)
          return () => { mine.splice(mine.indexOf(l), 1) }
        },
        retry() {},
        close() { all.delete(mine) },
      }
    },
  }
  return relay
}
