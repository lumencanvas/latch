/** Sockets the Rust nodes open themselves (OSC's bridge), apart from the app's connections. */

type SocketEvent = { opened: true } | { bytes: Uint8Array } | { failed: true } | { closed: true }

export class SocketsHost {
  private readonly open = new Map<number, { ws: WebSocket; events: SocketEvent[] }>()
  private made = 0

  /** Throws as `new WebSocket` does (a URL it refuses). */
  connect(url: string, protocol: string | undefined): number {
    const ws = protocol === undefined ? new WebSocket(url) : new WebSocket(url, protocol)
    ws.binaryType = 'arraybuffer'
    const events: SocketEvent[] = []
    ws.onopen = () => events.push({ opened: true })
    ws.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (data instanceof ArrayBuffer) events.push({ bytes: new Uint8Array(data) })
    }
    ws.onerror = () => events.push({ failed: true })
    ws.onclose = () => events.push({ closed: true })
    this.open.set(++this.made, { ws, events })
    return this.made
  }

  events(socket: number): SocketEvent[] {
    return this.open.get(socket)?.events.splice(0) ?? []
  }

  send(socket: number, bytes: Uint8Array<ArrayBuffer>): void {
    this.open.get(socket)?.ws.send(bytes)
  }

  close(socket: number): void {
    const ws = this.open.get(socket)?.ws
    this.open.delete(socket)
    if (!ws) return
    ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null
    ws.close()
  }
}
