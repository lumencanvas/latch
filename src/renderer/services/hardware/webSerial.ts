
// Web Serial API types (not in standard lib.dom.d.ts)
export interface SerialPortOptions {
  baudRate: number
  dataBits?: number
  stopBits?: number
  parity?: 'none' | 'even' | 'odd'
  bufferSize?: number
  flowControl?: 'none' | 'hardware'
}

export interface SerialPortInfo {
  usbVendorId?: number
  usbProductId?: number
}

export interface WebSerialPort {
  readonly readable: ReadableStream<Uint8Array> | null
  readonly writable: WritableStream<Uint8Array> | null
  getInfo(): SerialPortInfo
  open(options: SerialPortOptions): Promise<void>
  close(): Promise<void>
}

export interface WebSerial {
  requestPort(options?: { filters?: { usbVendorId?: number; usbProductId?: number }[] }): Promise<WebSerialPort>
  getPorts(): Promise<WebSerialPort[]>
}

/**
 * Release a serial connection: cancel the reader (releasing its lock — port.close() rejects while
 * a reader holds the stream), then close the port. Both promises are caught: they reject once
 * the device is unplugged, which would otherwise surface as an unhandled rejection. Resolves once
 * the port can be opened again.
 */
export function closeSerialConnection(conn: { port: WebSerialPort; reader: ReadableStreamDefaultReader<Uint8Array> | null }): Promise<void> {
  const reader = conn.reader
  conn.reader = null
  const cancelled = reader ? reader.cancel().catch(() => {}).then(() => { try { reader.releaseLock() } catch { /* ignore */ } }) : Promise.resolve()
  return cancelled.then(() => conn.port.close()).catch(() => {})
}
