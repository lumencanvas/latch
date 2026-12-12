/**
 * A scripted CONDUYT board behind the fake serial port (tests/helpers/fakeSerial.ts), for recording
 * the CONDUYT nodes with the real conduyt-js. It decodes what the host writes (COBS frames of
 * CONDUYT packets) and answers each command between frames, as a board on a USB link would before
 * the next frame: the answers reach the page as `serialData`, so a recording holds every byte both
 * ways and the native replay needs none of this.
 *
 * Answers: HELLO with the story's capabilities; a pin read with the pin's value; a module read
 * (encoder count, DHT) with what the story set, after the module's id as firmware 1.0 sends it;
 * datastream reads refused as firmware 1.0 refuses them, unless the story gives the value; everything
 * else ACKed. A rule can NAK
 * commands instead, and a silent board answers nothing (the SDK times out).
 */
import { CMD, EVT, ERR, cobsDecode, cobsEncode, wireDecode, wireEncode, makePacket } from 'conduyt-js'

export interface ConduytConfig {
  firmware?: string
  version?: [number, number, number]
  /** Each pin's capability bits (PIN_CAP), pin 0 first. */
  pins?: number[]
  /** Module names, ids from 0 in this order. */
  modules?: string[]
  datastreams?: Array<{ name: string; type: number; unit?: string; writable?: boolean }>
}

/** NAK commands of this type (and first payload byte, if given) with this error (ERR name). */
export interface ConduytRule {
  cmd: keyof typeof CMD
  first?: number
  nak: keyof typeof ERR
}

const fixed = (s: string, n: number): number[] => {
  const b = [...new TextEncoder().encode(s)].slice(0, n)
  return [...b, ...new Array<number>(n - b.length).fill(0)]
}

export class FakeConduytBoard {
  /** Commands written and not answered yet: [type, seq, payload]. */
  private pending: Array<[number, number, Uint8Array]> = []
  private partial: number[] = []
  /** Unsolicited packets for the next answer: [type, payload]. */
  private pushes: Array<[number, number[]]> = []
  silent = false
  rules: ConduytRule[] = []
  pinValues = new Map<number, number>()
  /** Module name → the data its read command (0x02) answers. */
  moduleData = new Map<string, number[]>()
  /** Datastream index → the value its read answers (after the index); unset, reads are refused. */
  streamData = new Map<number, number[]>()

  constructor(private readonly config: ConduytConfig) {}

  /** The port opened (again): the board restarts, forgetting what it was asked. */
  reset(): void {
    this.pending = []
    this.partial = []
  }

  /** Bytes the host wrote. */
  written(bytes: number[]): void {
    for (const b of bytes) {
      if (b !== 0) {
        this.partial.push(b)
        continue
      }
      const frame = cobsDecode(new Uint8Array(this.partial))
      this.partial = []
      if (!frame) continue
      try {
        const p = wireDecode(frame)
        this.pending.push([p.type, p.seq, p.payload])
      } catch {
        // not a packet: a board ignores it
      }
    }
  }

  push(type: number, payload: number[]): void {
    this.pushes.push([type, payload])
  }

  /** Everything the board says now (pushed events first, then each waiting command's answer), or null. */
  answer(): number[] | null {
    const out: number[] = []
    const send = (type: number, seq: number, payload: number[]) => {
      out.push(...cobsEncode(wireEncode(makePacket(type, seq, new Uint8Array(payload)))), 0)
    }
    for (const [type, payload] of this.pushes.splice(0)) send(type, 0, payload)
    if (!this.silent) for (const [type, seq, payload] of this.pending.splice(0)) this.reply(type, seq, payload, send)
    return out.length ? out : null
  }

  private reply(type: number, seq: number, payload: Uint8Array, send: (type: number, seq: number, payload: number[]) => void): void {
    const rule = this.rules.find((r) => CMD[r.cmd] === type && (r.first === undefined || r.first === payload[0]))
    if (rule) return send(EVT.NAK, seq, [ERR[rule.nak]])
    switch (type) {
      case CMD.HELLO:
        return send(EVT.HELLO_RESP, seq, this.hello())
      case CMD.PING:
        return send(EVT.PONG, seq, [])
      case CMD.PIN_READ: {
        const v = this.pinValues.get(payload[0]) ?? 0
        return send(EVT.PIN_READ_RESP, seq, [payload[0], v & 0xff, (v >> 8) & 0xff])
      }
      case CMD.MOD_CMD: {
        const name = this.config.modules?.[payload[0]]
        const data = name !== undefined && payload[1] === 0x02 ? this.moduleData.get(name) : undefined
        return data ? send(EVT.MOD_RESP, seq, [payload[0], ...data]) : send(EVT.ACK, seq, [])
      }
      case CMD.DS_READ: {
        const data = this.streamData.get(payload[0])
        return data ? send(EVT.DS_READ_RESP, seq, [payload[0], ...data]) : send(EVT.NAK, seq, [ERR.UNKNOWN_DATASTREAM])
      }
      default:
        return send(EVT.ACK, seq, [])
    }
  }

  private hello(): number[] {
    const c = this.config
    const pins = c.pins ?? []
    const modules = c.modules ?? []
    const ds = c.datastreams ?? []
    return [
      ...fixed(c.firmware ?? 'LatchTest', 16),
      ...(c.version ?? [1, 0, 0]),
      ...new Array<number>(8).fill(0), // mcu id
      0, // OTA
      pins.length,
      ...pins,
      1, 1, 1, // I2C, SPI, UART
      0x00, 0x02, // max payload 512
      modules.length,
      ...modules.flatMap((m, i) => [i, ...fixed(m, 8), 1, 0, 0]),
      ds.length,
      ...ds.flatMap((d) => [...fixed(d.name, 16), d.type, ...fixed(d.unit ?? '', 8), d.writable ? 1 : 0, 0xff, 0]),
    ]
  }
}
