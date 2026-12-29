/** Sockets the Rust nodes open themselves (OSC's bridge), apart from the app's connections. */

type SocketEvent = { opened: true } | { bytes: Uint8Array } | { failed: true } | { closed: true }

export class SocketsHost {
  private readonly open = new Map<number, { ws: WebSocket; events: SocketEvent[] }>()
  private made = 0

  /** `arrived`: something came on a socket, so what waits for it needn't wait for the next frame. */
  constructor(private readonly arrived: () => void) {}

  /** Throws as `new WebSocket` does (a URL it refuses). */
  connect(url: string, protocol: string | undefined): number {
    const ws = protocol === undefined ? new WebSocket(url) : new WebSocket(url, protocol)
    ws.binaryType = 'arraybuffer'
    const events: SocketEvent[] = []
    const heard = (event: SocketEvent): void => {
      events.push(event)
      this.arrived()
    }
    ws.onopen = () => heard({ opened: true })
    ws.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (data instanceof ArrayBuffer) heard({ bytes: new Uint8Array(data) })
    }
    ws.onerror = () => heard({ failed: true })
    ws.onclose = () => heard({ closed: true })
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
