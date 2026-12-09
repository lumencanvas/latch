/**
 * The byte languages of cheap Bluetooth thermal printers, as pure functions (no Web Bluetooth).
 *
 * The encodings follow the maintainer's working printer benches (TACK, sigil-pi's Platen) and the
 * Phomemo T02 drivers:
 *
 * - `escpos`: plain ESC/POS `GS v 0` raster, MSB-first. Over Nordic UART or FFF0 (ORGBRO X3) it
 *   needs `DC2 n` density first, or the firmware prints blank.
 * - `phomemo`: ESC/POS with Phomemo's `1f 11 02 04` after `ESC @`, in blocks of at most 255 rows.
 * - `cat`: the "cat printer" family (GB01/GT01/MX/YT…, service AE30/AF30): `51 78` framed packets
 *   with a CRC-8, one per row, LSB-first, density as print energy; the printer asks to pause and
 *   resume on its notify characteristic (command 0xAE).
 * - `yhk`: YHK / WalkPrint: ESC/POS inside YHK's `1d 49 f0 19` start, picture rotated 180°, ended
 *   with bare line feeds (it ignores `ESC d`).
 * - `luck`: LuckPrinter / Lujiang (Crafts&Co, DP-L1S and rebrands, on FF00): ESC/POS raster between
 *   vendor enable / wake / stop commands, with pauses; without them it prints nothing.
 * - `mxw`: the newer cat printer, MXW01 (service AE30): `22 21` framed control packets on AE01 (0xA9
 *   print request with the row count, 0xAD end), the picture LSB-first on its own characteristic,
 *   AE03. As in the `catprinter` Rust crate (MXW01 only); no darkness command is known for it.
 */
import { monochrome, type DitherMode } from './escpos'

export type PrinterProtocol = 'escpos' | 'phomemo' | 'cat' | 'mxw' | 'yhk' | 'luck'

export const PRINTER_PROTOCOLS: { value: PrinterProtocol; label: string }[] = [
  { value: 'escpos', label: 'ESC/POS' },
  { value: 'phomemo', label: 'Phomemo (M02, T02)' },
  { value: 'cat', label: 'Cat printer (GB01, GT01, MX, YT)' },
  { value: 'mxw', label: 'Cat printer, MXW01' },
  { value: 'yhk', label: 'YHK / WalkPrint' },
  { value: 'luck', label: 'LuckPrinter (Lujiang rebrands)' },
]

/** One write to the printer, then a pause before the next (LuckPrinter needs them). */
export interface PrintStep {
  bytes: Uint8Array
  waitMs?: number
  /** Write to the printer's data characteristic (the MXW01's AE03) rather than its command one. */
  target?: 'data'
}

export interface JobOptions {
  mode?: DitherMode
  threshold?: number
  /** 1–100: print energy, density or heat, by protocol. */
  darkness?: number
  /** Paper to feed after the picture, in text lines (about 24 dots each). */
  feedLines?: number
  /** ESC/POS over Nordic UART or FFF0: send `DC2 n` density first (ORGBRO X3). */
  density?: boolean
  /** Turn the print over (it comes out upside down); undoes YHK's own turn. */
  flip?: boolean
}

const u8 = (a: number[]) => Uint8Array.from(a)

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}

/** CRC-8 (polynomial 0x07) over a cat-printer packet's payload. */
export function crc8(data: Uint8Array | number[]): number {
  let c = 0
  for (let i = 0; i < data.length; i++) {
    c ^= data[i]
    for (let b = 0; b < 8; b++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff
  }
  return c
}

/** A cat printer packet: `51 78 cmd 00 lenL lenH payload crc ff`. */
export function catPacket(cmd: number, payload: Uint8Array | number[]): Uint8Array {
  return framed(0x51, 0x78, cmd, payload)
}

/** An MXW01 control packet: the same frame, `22 21 cmd 00 lenL lenH payload crc ff`. */
export function mxwPacket(cmd: number, payload: Uint8Array | number[]): Uint8Array {
  return framed(0x22, 0x21, cmd, payload)
}

function framed(a: number, b: number, cmd: number, payload: Uint8Array | number[]): Uint8Array {
  const n = payload.length
  const out = new Uint8Array(8 + n)
  out[0] = a; out[1] = b; out[2] = cmd; out[3] = 0
  out[4] = n & 0xff; out[5] = (n >> 8) & 0xff
  out.set(payload, 6)
  out[6 + n] = crc8(payload)
  out[7 + n] = 0xff
  return out
}

const CAT_LATTICE_START = [0xaa, 0x55, 0x17, 0x38, 0x44, 0x5f, 0x5f, 0x5f, 0x44, 0x38, 0x2c]
const CAT_LATTICE_END = [0xaa, 0x55, 0x17, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x17]

/**
 * Pack a 1-bit bitmap (`1` = black) into rows of bytes: MSB-first for ESC/POS (leftmost pixel in
 * bit 7), LSB-first for cat printers; `rot180` turns the picture over (YHK).
 */
export function packRows(mono: Uint8Array, width: number, height: number, o: { lsbFirst?: boolean; rot180?: boolean } = {}): Uint8Array[] {
  const bytes = Math.ceil(width / 8)
  const rows: Uint8Array[] = []
  for (let oy = 0; oy < height; oy++) {
    const sy = o.rot180 ? height - 1 - oy : oy
    const row = new Uint8Array(bytes)
    for (let ox = 0; ox < width; ox++) {
      const sx = o.rot180 ? width - 1 - ox : ox
      if (mono[sy * width + sx]) row[ox >> 3] |= o.lsbFirst ? 1 << (ox & 7) : 0x80 >> (ox & 7)
    }
    rows.push(row)
  }
  return rows
}

/** `GS v 0` blocks of at most `band` rows. */
function rasterBlocks(rows: Uint8Array[], band: number): Uint8Array[] {
  const out: Uint8Array[] = []
  const w = rows[0]?.length ?? 0
  for (let y = 0; y < rows.length; y += band) {
    const part = rows.slice(y, y + band)
    out.push(u8([0x1d, 0x76, 0x30, 0x00, w & 0xff, (w >> 8) & 0xff, part.length & 0xff, (part.length >> 8) & 0xff]), ...part)
  }
  return out
}

const pct = (darkness: number | undefined) => Math.max(1, Math.min(100, darkness ?? 50)) / 100

/** The print, as steps, for an RGBA picture already at the printer's width. */
export function buildJob(protocol: PrinterProtocol, rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, o: JobOptions = {}): PrintStep[] {
  const mono = monochrome(rgba, width, height, o.mode ?? 'floyd', o.threshold ?? 128)
  const feed = Math.max(0, Math.round(o.feedLines ?? 3))
  const d = pct(o.darkness)
  // The picture turned over: YHK's firmware wants it so; Flip turns it (back) for any printer.
  const rot180 = (protocol === 'yhk') !== !!o.flip
  switch (protocol) {
    case 'mxw': {
      const rows = packRows(mono, width, height, { lsbFirst: true, rot180 })
      return mxwJob(rows, feed * 24)
    }
    case 'cat': {
      const rows = packRows(mono, width, height, { lsbFirst: true, rot180 })
      const energy = Math.max(256, Math.round(d * 0xffff))
      const dots = Math.min(0xffff, feed * 24)
      const parts = [
        catPacket(0xa3, [0x00]), // get state
        catPacket(0xa4, [0x33]), // quality
        catPacket(0xa6, CAT_LATTICE_START),
        catPacket(0xbd, [0x23]), // speed
        catPacket(0xaf, [energy & 0xff, (energy >> 8) & 0xff]),
        catPacket(0xbe, [0x00]), // image mode
        ...rows.map((r) => catPacket(0xa2, r)),
      ]
      if (dots > 0) parts.push(catPacket(0xa1, [dots & 0xff, (dots >> 8) & 0xff]))
      parts.push(catPacket(0xa6, CAT_LATTICE_END))
      return [{ bytes: concat(parts) }]
    }
    case 'yhk': {
      const rows = packRows(mono, width, height, { rot180 })
      return [{ bytes: concat([
        u8([0x1b, 0x40]),
        u8([0x1b, 0x20, Math.round(d * 255)]), // density (ignored by some firmware)
        u8([0x1d, 0x49, 0xf0, 0x19]), // YHK start-print
        ...rasterBlocks(rows, 0xffff),
        new Uint8Array(Math.max(4, feed)).fill(0x0a), // bare line feeds end it
      ]) }]
    }
    case 'luck': {
      const rows = packRows(mono, width, height, { rot180 })
      const level = d < 0.34 ? 0 : d < 0.67 ? 1 : 2
      return [
        { bytes: u8([0x10, 0xff, 0x10, 0x00, level]), waitMs: 300 }, // density
        { bytes: u8([0x10, 0xff, 0xf1, 0x03]), waitMs: 300 }, // enable
        { bytes: new Uint8Array(12), waitMs: 300 }, // wake
        { bytes: concat(rasterBlocks(rows, 0xffff)), waitMs: 500 },
        { bytes: u8([0x1b, 0x4a, Math.min(255, Math.max(1, feed * 24))]), waitMs: 300 }, // ESC J n dots
        { bytes: u8([0x10, 0xff, 0xf1, 0x45]), waitMs: 1500 }, // stop
      ]
    }
    case 'phomemo':
    case 'escpos':
    default: {
      const rows = packRows(mono, width, height, { rot180 })
      const head = [u8([0x1b, 0x40])]
      if (protocol === 'phomemo') head.push(u8([0x1f, 0x11, 0x02, 0x04]))
      else if (o.density) head.push(u8([0x12, Math.round(d * 255)])) // DC2 n
      // Phomemo's drivers keep to 255 rows a block; other ESC/POS printers take one block (the
      // working ORGBRO X3 gateway sends one).
      const band = protocol === 'phomemo' ? 255 : 0xffff
      return [{ bytes: concat([...head, ...rasterBlocks(rows, band), u8([0x1b, 0x64, Math.min(255, feed)])]) }]
    }
  }
}

/**
 * An MXW01 print: ask with the row count (0xA9: rows, 0x30, mode 0 = 1 bit), send the rows to the
 * data characteristic, end with 0xAD. It has no feed command, so `blank` white rows follow.
 */
function mxwJob(rows: Uint8Array[], blank: number): PrintStep[] {
  const w = rows[0]?.length ?? 48
  const all = [...rows]
  for (let i = 0; i < blank; i++) all.push(new Uint8Array(w))
  const n = Math.min(0xffff, all.length)
  return [
    { bytes: mxwPacket(0xa9, [n & 0xff, (n >> 8) & 0xff, 0x30, 0x00]), waitMs: 300 },
    { bytes: concat(all.slice(0, n)), target: 'data' },
    { bytes: mxwPacket(0xad, [0x00]), waitMs: 500 },
  ]
}

/** Feed paper by `lines` text lines, in the printer's own language. */
export function feedJob(protocol: PrinterProtocol, lines: number, width = 384): PrintStep[] {
  const n = Math.max(0, Math.min(40, Math.round(lines)))
  switch (protocol) {
    case 'cat': return [{ bytes: concat([catPacket(0xbd, [0x19]), catPacket(0xa1, [(n * 24) & 0xff, ((n * 24) >> 8) & 0xff])]) }]
    case 'mxw': return mxwJob([new Uint8Array(Math.ceil(width / 8))], Math.max(0, n * 24 - 1))
    case 'yhk': return [{ bytes: new Uint8Array(Math.max(1, n)).fill(0x0a) }]
    case 'luck': return [{ bytes: u8([0x1b, 0x4a, Math.min(255, Math.max(1, n * 24))]) }]
    default: return [{ bytes: u8([0x1b, 0x64, n]) }]
  }
}

/** Cat printers' "pause" / "resume" (command 0xAE) in a notification; null when it says neither. */
export function catFlowControl(v: Uint8Array): boolean | null {
  let paused: boolean | null = null
  for (let i = 0; i + 5 < v.length; ) {
    if (v[i] === 0x51 && v[i + 1] === 0x78) {
      const len = v[i + 4] | (v[i + 5] << 8)
      if (v[i + 2] === 0xae) paused = ((v[i + 6] ?? 0) & 0x10) !== 0
      i += 8 + len
    } else i++
  }
  return paused
}

/** Cat-family names: they speak `51 78` whatever service they come in on. */
const CAT_NAME = /^(GB0|GB2|GT0|GT2|MX0|MX1|YT0|Cat|YUE)/i

/** The protocol a printer's name gives away, if it does (YHK D346 → yhk, GB01 → cat, MXW01 → mxw). */
export function protocolFromName(name: string | undefined | null): PrinterProtocol | null {
  const n = (name ?? '').trim()
  if (/^YHK/i.test(n)) return 'yhk'
  if (/^MXW/i.test(n)) return 'mxw'
  if (CAT_NAME.test(n)) return 'cat'
  return null
}

/**
 * Every service a printer's data might hide behind: Web Bluetooth only shows a page the services
 * it asked for when the device was chosen, so the device profile requests all of these.
 */
export const PRINTER_SERVICES: (string | number)[] = [
  0xae30, 0xaf30, 0x18f0,
  0xff00, 0xff10, 0xff20, 0xff80, 0xff90, 0xffa0, 0xffb0, 0xffc0, 0xffd0, 0xffe0, 0xffe5, 0xfff0, 0xfff5,
  0xfee0, 0xfee7, 0xfd00, 0xfd30, 0xfdab,
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // ISSC transparent UART
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e', // Nordic UART
]

/** Names printers advertise (TACK's and Platen's lists together): what the printer chooser shows.
 *  Web Bluetooth's namePrefix is case-sensitive, hence 'Cat' and 'cat'. */
export const PRINTER_NAME_PREFIXES = [
  'GB', 'GT', 'YT', 'MX', 'Cat', 'cat', 'YUE', 'YHK',
  'M0', 'M110', 'M120', 'M200', 'M220', 'T0', 'P0', 'Mr.in', 'Phomemo', 'Memo',
  'X1', 'X3', 'Z3', 'D1', 'ORG', 'Peri', 'Paper', 'MTP', 'MPT', 'PT', 'ST', 'JX', 'Mini',
]
