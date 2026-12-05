/**
 * DMX512 over USB serial interfaces, the pure parts: the frames each interface takes, and placing
 * values into a universe. Wire formats as the node-dmx drivers send them (enttec-usb-dmx-pro.js,
 * dmxking-ultra-dmx-pro.js, enttec-open-usb-dmx.js):
 *
 * - **Pro-style widgets** (ENTTEC DMX USB Pro and compatibles, DMXKing ultraDMX): a message
 *   `0x7E, label, length LSB, length MSB, data…, 0xE7`. "Send DMX" is label 6; DMXKing's two-port
 *   Pro also takes 100 (port A) and 101 (port B). The data is the start code (0) and the channels.
 *   The widget makes the break itself.
 * - **Open DMX** (ENTTEC's FTDI cable without a processor): the host makes the frame: a break, then
 *   the start code and 512 channels at 250,000 baud, 8N2.
 */

export const CHANNELS = 512

export type DmxInterface = 'enttec-pro' | 'dmxking-a' | 'dmxking-b' | 'open-dmx'

export const INTERFACES: { value: DmxInterface; label: string }[] = [
  { value: 'enttec-pro', label: 'ENTTEC DMX USB Pro (and compatible)' },
  { value: 'dmxking-a', label: 'DMXKing ultraDMX Pro, port A' },
  { value: 'dmxking-b', label: 'DMXKing ultraDMX Pro, port B' },
  { value: 'open-dmx', label: 'ENTTEC Open DMX (FTDI)' },
]

const LABELS: Record<Exclude<DmxInterface, 'open-dmx'>, number> = { 'enttec-pro': 6, 'dmxking-a': 100, 'dmxking-b': 101 }

/** The serial settings every one of these takes (a Pro widget ignores the baud rate). */
export const SERIAL_OPTIONS = { baudRate: 250_000, dataBits: 8, stopBits: 2, parity: 'none' } as const

/** What to write for one frame of `universe` (512 channels) on `kind`. */
export function frameFor(kind: DmxInterface, universe: Uint8Array): Uint8Array {
  if (kind === 'open-dmx') {
    const out = new Uint8Array(1 + CHANNELS)
    out.set(universe.subarray(0, CHANNELS), 1) // [0] is the start code
    return out
  }
  const length = 1 + CHANNELS
  const out = new Uint8Array(4 + length + 1)
  out[0] = 0x7e
  out[1] = LABELS[kind]
  out[2] = length & 0xff
  out[3] = (length >> 8) & 0xff
  out[4] = 0 // start code
  out.set(universe.subarray(0, CHANNELS), 5)
  out[out.length - 1] = 0xe7
  return out
}

export function isInterface(v: unknown): v is DmxInterface {
  return INTERFACES.some((i) => i.value === v)
}

/** A value as a channel level: 0–255, or 0–1 scaled when `unit`. Not a number is 0. */
export function level(v: unknown, unit: boolean): number {
  const n = typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : Number(v)
  if (!Number.isFinite(n)) return 0
  const x = unit ? n * 255 : n
  return Math.max(0, Math.min(255, Math.round(x)))
}

/** A DMX address (1–512) from anything; out of range clamps. */
export function address(v: unknown, fallback = 1): number {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.max(1, Math.min(CHANNELS, n)) : fallback
}

/**
 * The universe for `values` placed from `start` (1-based): a list of levels, or a typed array.
 * Values past channel 512 are dropped. `null`/`undefined` entries leave the channel at 0.
 */
export function universeFrom(values: unknown, start: number, unit: boolean): Uint8Array {
  const out = new Uint8Array(CHANNELS)
  const list = Array.isArray(values) ? values : ArrayBuffer.isView(values) && !(values instanceof DataView) ? Array.from(values as unknown as ArrayLike<number>) : null
  if (!list) return out
  const from = address(start) - 1
  for (let i = 0; i < list.length && from + i < CHANNELS; i++) {
    if (list[i] !== null && list[i] !== undefined) out[from + i] = level(list[i], unit)
  }
  return out
}

// ---- Fixtures ------------------------------------------------------------------------------------

/**
 * A fixture's channels in order, as written in its manual: `r g b` for an RGB par, `d r g b w` for
 * a dimmer + RGBW one, `p t d r g b` for a small moving head. Tokens:
 *
 * - `d` dimmer, `r` `g` `b` red green blue, `w` white, `s` strobe;
 * - `p` `t` pan and tilt, one channel each; `P` `T` 16-bit (coarse, then fine: two channels);
 * - a number 0–255 for a channel held at that value (a mode channel);
 * - `-` for a channel left at 0.
 */
export type Token = 'd' | 'r' | 'g' | 'b' | 'w' | 's' | 'p' | 't' | 'P' | 'T' | '-' | number

export function parseLayout(text: unknown): Token[] {
  const out: Token[] = []
  for (const raw of String(text ?? '').trim().split(/[\s,]+/)) {
    if (!raw) continue
    if (/^\d+$/.test(raw)) out.push(Math.min(255, Number(raw)))
    else if (/^[drgbwsptPT-]$/.test(raw)) out.push(raw as Token)
    else if (/^[drgbwspt]$/i.test(raw)) out.push(raw.toLowerCase() as Token)
  }
  return out
}

/** How many channels a layout takes (16-bit pan and tilt take two). */
export function layoutWidth(layout: readonly Token[]): number {
  return layout.reduce<number>((n, t) => n + (t === 'P' || t === 'T' ? 2 : 1), 0)
}

export interface FixtureLevels {
  /** Red, green, blue, 0–1. */
  rgb: [number, number, number]
  dimmer: number
  white: number
  strobe: number
  pan: number
  tilt: number
}

const byte = (x: number) => Math.max(0, Math.min(255, Math.round(x * 255)))
const unit = (x: number) => Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0))

/**
 * Write one fixture into `universe` at `start` (1-based). With no dimmer channel, the dimmer
 * scales the colour, so an RGB-only fixture still dims. Channels past 512 are dropped.
 */
export function writeFixture(universe: Uint8Array, start: number, layout: readonly Token[], v: FixtureLevels): void {
  const hasDimmer = layout.includes('d')
  const k = hasDimmer ? 1 : unit(v.dimmer)
  let at = start - 1
  const put = (x: number) => {
    if (at >= 0 && at < CHANNELS) universe[at] = x
    at++
  }
  for (const t of layout) {
    if (typeof t === 'number') put(t)
    else if (t === '-') put(0)
    else if (t === 'd') put(byte(unit(v.dimmer)))
    else if (t === 'r') put(byte(unit(v.rgb[0]) * k))
    else if (t === 'g') put(byte(unit(v.rgb[1]) * k))
    else if (t === 'b') put(byte(unit(v.rgb[2]) * k))
    else if (t === 'w') put(byte(unit(v.white) * k))
    else if (t === 's') put(byte(unit(v.strobe)))
    else if (t === 'p' || t === 't') put(byte(unit(t === 'p' ? v.pan : v.tilt)))
    else {
      const fine = Math.round(unit(t === 'P' ? v.pan : v.tilt) * 65535)
      put(fine >> 8)
      put(fine & 0xff)
    }
  }
}
