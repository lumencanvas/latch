/**
 * A connection to the relay that stays up: it comes back by itself, however long the network is out,
 * and listens again to what it listened to. (CLASP's own reconnecting stops after ten tries.)
 * What's sent while it's down is lost: pipe.ts sends again what matters.
 */
import type { Clasp } from '@clasp-to/core'

type Bytes = Uint8Array<ArrayBuffer>

export interface Relay {
  send(address: string, bytes: Bytes): void
  /** Hear an address (`*`: one segment of any name). Returns what stops it. */
  listen(pattern: string, heard: (bytes: Bytes, address: string) => void): () => void
  /** Connect now rather than at the next try: the page was just shown, or the network is back. */
  retry(): void
  close(): void
}

const FIRST_WAIT_MS = 1000
const LONGEST_WAIT_MS = 15_000

export function openRelay(url: string, changed: (up: boolean) => void): Relay {
  const listening = new Set<{ pattern: string; heard: (bytes: Bytes, address: string) => void; stop?: () => void }>()
  let client: Clasp | null = null
  let up = false
  let closed = false
  let connecting = false
  let wait = FIRST_WAIT_MS
  let timer: ReturnType<typeof setTimeout> | null = null

  const listen = (l: { pattern: string; heard: (bytes: Bytes, address: string) => void; stop?: () => void }) => {
    l.stop = client?.on(l.pattern, (value, address) => {
      // Anyone can send here, in any shape.
      if (value instanceof Uint8Array) l.heard(new Uint8Array(value), address)
    })
  }

  function down(): void {
    client?.close()
    client = null
    if (up) {
      up = false
      changed(false)
    }
    if (closed || timer) return
    timer = setTimeout(() => {
      timer = null
      void connect()
    }, wait)
    wait = Math.min(wait * 1.7, LONGEST_WAIT_MS)
  }

  async function connect(): Promise<void> {
    if (closed || connecting || up) return
    connecting = true
    try {
      const { Clasp } = await import('@clasp-to/core')
      const next = new Clasp(url, { name: 'LATCH remote', reconnect: false })
      client = next
      next.onDisconnect(() => {
        if (client === next) down()
      })
      await next.connect()
      if (closed || client !== next) return next.close()
      up = true
      wait = FIRST_WAIT_MS
      for (const l of listening) listen(l)
      changed(true)
    } catch {
      down()
    } finally {
      connecting = false
    }
  }

  void connect()
  return {
    send(address, bytes) {
      if (up) client?.emit(address, bytes)
    },
    listen(pattern, heard) {
      const l = { pattern, heard, stop: undefined as (() => void) | undefined }
      listening.add(l)
      if (up) listen(l)
      return () => {
        listening.delete(l)
        l.stop?.()
      }
    },
    retry() {
      wait = FIRST_WAIT_MS
      if (timer) clearTimeout(timer)
      timer = null
      void connect()
    },
    close() {
      closed = true
      if (timer) clearTimeout(timer)
      timer = null
      down()
      listening.clear()
    },
  }
}
