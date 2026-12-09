import { describe, it, expect } from 'vitest'
import { buildJob, catFlowControl, catPacket, crc8, feedJob, mxwPacket, packRows, protocolFromName } from '@/services/ble/escpos/printerProtocols'

/** An RGBA picture: `black(x, y)` paints a pixel black, everything else white. */
function rgba(w: number, h: number, black: (x: number, y: number) => boolean): Uint8ClampedArray {
  const d = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = black(x, y) ? 0 : 255
    d.set([v, v, v, 255], (y * w + x) * 4)
  }
  return d
}
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ')
const indexOf = (hay: Uint8Array, needle: number[], from = 0) => {
  outer: for (let i = from; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer
    return i
  }
  return -1
}

describe('cat printers (51 78)', () => {
  it('frames packets with the CRC-8 the printers check (the documented quality packet)', () => {
    expect(hex(catPacket(0xa4, [0x33]))).toBe('51 78 a4 00 01 00 33 99 ff')
    expect(crc8([0x00])).toBe(0)
  })

  it('sends one row packet per line, LSB-first, between lattice start and end, at the darkness asked', () => {
    // Leftmost pixel black only: LSB-first puts it in bit 0.
    const job = buildJob('cat', rgba(16, 3, (x) => x === 0), 16, 3, { mode: 'threshold', darkness: 100, feedLines: 0 })
    expect(job).toHaveLength(1)
    const b = job[0].bytes
    expect(indexOf(b, [0x51, 0x78, 0xa6, 0x00, 0x0b, 0x00, 0xaa, 0x55, 0x17, 0x38])).toBeGreaterThan(0) // lattice start
    expect(indexOf(b, [0x51, 0x78, 0xaf, 0x00, 0x02, 0x00, 0xff, 0xff])).toBeGreaterThan(0) // energy 0xFFFF
    let rows = 0
    for (let i = indexOf(b, [0x51, 0x78, 0xa2]); i >= 0; i = indexOf(b, [0x51, 0x78, 0xa2], i + 1)) {
      expect([...b.subarray(i + 4, i + 8)]).toEqual([2, 0, 0x01, 0x00]) // 2 bytes, bit 0 set
      rows++
    }
    expect(rows).toBe(3)
    expect(hex(b.subarray(b.length - 19))).toBe(hex(catPacket(0xa6, [0xaa, 0x55, 0x17, 0, 0, 0, 0, 0, 0, 0, 0x17])))
  })

  it('reads pause and resume from the notify characteristic', () => {
    expect(catFlowControl(catPacket(0xae, [0x10]))).toBe(true)
    expect(catFlowControl(catPacket(0xae, [0x00]))).toBe(false)
    expect(catFlowControl(catPacket(0xa3, [0x00]))).toBeNull()
  })
})

describe('ESC/POS families', () => {
  it('plain ESC/POS: one GS v 0 block, MSB-first, DC2 density only when the transport needs it', () => {
    const pic = rgba(8, 300, (x) => x === 0)
    const plain = buildJob('escpos', pic, 8, 300, { mode: 'threshold', feedLines: 3 })[0].bytes
    expect(hex(plain.subarray(0, 10))).toBe('1b 40 1d 76 30 00 01 00 2c 01') // 300 rows in one block
    expect(plain[10]).toBe(0x80)
    expect(hex(plain.subarray(plain.length - 3))).toBe('1b 64 03')
    const x3 = buildJob('escpos', pic, 8, 300, { mode: 'threshold', density: true, darkness: 100 })[0].bytes
    expect(hex(x3.subarray(0, 4))).toBe('1b 40 12 ff')
  })

  it('Phomemo: its header, and blocks of at most 255 rows', () => {
    const b = buildJob('phomemo', rgba(8, 300, () => false), 8, 300, { feedLines: 0 })[0].bytes
    expect(hex(b.subarray(0, 6))).toBe('1b 40 1f 11 02 04')
    const blocks: number[] = []
    for (let i = indexOf(b, [0x1d, 0x76, 0x30, 0x00]); i >= 0; i = indexOf(b, [0x1d, 0x76, 0x30, 0x00], i + 8 + blocks[blocks.length - 1])) blocks.push(b[i + 6] | (b[i + 7] << 8))
    expect(blocks).toEqual([255, 45])
  })

  it('YHK: the start sequence, the picture turned over, and bare line feeds to end', () => {
    const b = buildJob('yhk', rgba(8, 2, (x, y) => x === 0 && y === 0), 8, 2, { mode: 'threshold', feedLines: 2 })[0].bytes
    expect(indexOf(b, [0x1d, 0x49, 0xf0, 0x19])).toBe(5)
    const g = indexOf(b, [0x1d, 0x76, 0x30, 0x00])
    expect([...b.subarray(g + 8, g + 10)]).toEqual([0x00, 0x01]) // top-left pixel is now bottom-right
    expect(hex(b.subarray(b.length - 4))).toBe('0a 0a 0a 0a') // at least four
  })

  it('LuckPrinter: density, enable, wake, the picture, feed and stop, with their pauses', () => {
    const steps = buildJob('luck', rgba(8, 2, () => true), 8, 2, { darkness: 90, feedLines: 2 })
    expect(steps.map((s) => hex(s.bytes.subarray(0, 4)))).toEqual(['10 ff 10 00', '10 ff f1 03', '00 00 00 00', '1d 76 30 00', '1b 4a 30', '10 ff f1 45'])
    expect(steps[0].bytes[4]).toBe(2) // density level 0–2
    expect(steps.map((s) => s.waitMs)).toEqual([300, 300, 300, 500, 300, 1500])
  })

  it('feeds paper in each printer’s language', () => {
    const one = (p: Parameters<typeof feedJob>[0], n: number) => hex(feedJob(p, n)[0].bytes)
    expect(one('escpos', 4)).toBe('1b 64 04')
    expect(one('yhk', 3)).toBe('0a 0a 0a')
    expect(one('luck', 2)).toBe('1b 4a 30')
    expect(one('cat', 1)).toBe(hex(new Uint8Array([...catPacket(0xbd, [0x19]), ...catPacket(0xa1, [24, 0])])))
    // The MXW01 has no feed command: it prints blank rows.
    const mxw = feedJob('mxw', 1)
    expect(hex(mxw[0].bytes)).toBe(hex(mxwPacket(0xa9, [24, 0, 0x30, 0])))
    expect([mxw[1].target, mxw[1].bytes.length, mxw[1].bytes.every((b) => b === 0)]).toEqual(['data', 24 * 48, true])
  })

  it('Flip turns any printer’s picture over, and undoes YHK’s own turn', () => {
    const pic = rgba(8, 2, (x, y) => x === 0 && y === 0)
    const firstRow = (p: 'escpos' | 'yhk', flip: boolean) => {
      const b = buildJob(p, pic, 8, 2, { mode: 'threshold', flip })[0].bytes
      const g = indexOf(b, [0x1d, 0x76, 0x30, 0x00])
      return [b[g + 8], b[g + 9]]
    }
    expect(firstRow('escpos', false)).toEqual([0x80, 0x00])
    expect(firstRow('escpos', true)).toEqual([0x00, 0x01])
    expect(firstRow('yhk', false)).toEqual([0x00, 0x01])
    expect(firstRow('yhk', true)).toEqual([0x80, 0x00])
  })
})

describe('MXW01 (22 21)', () => {
  it('asks to print with the row count, sends the rows LSB-first to the data characteristic, then ends', () => {
    const steps = buildJob('mxw', rgba(16, 3, (x) => x === 0), 16, 3, { mode: 'threshold', feedLines: 0 })
    expect(hex(steps[0].bytes)).toBe('22 21 a9 00 04 00 03 00 30 00 ' + crc8([3, 0, 0x30, 0]).toString(16).padStart(2, '0') + ' ff')
    expect(steps[1].target).toBe('data')
    expect([...steps[1].bytes]).toEqual([1, 0, 1, 0, 1, 0]) // 3 rows of 2 bytes, bit 0 = leftmost
    expect(hex(steps[2].bytes)).toBe('22 21 ad 00 01 00 00 00 ff')
    expect(steps[0].waitMs).toBeGreaterThan(0) // the printer answers the request before the data
  })
})

describe('telling printers apart', () => {
  it('goes by name where the name gives it away', () => {
    expect(protocolFromName('YHK D346')).toBe('yhk')
    expect(protocolFromName('GB01')).toBe('cat')
    expect(protocolFromName('MXW01')).toBe('mxw')
    expect(protocolFromName('MX10')).toBe('cat')
    expect(protocolFromName('T02')).toBeNull() // its service says (FF00: Phomemo)
    expect(protocolFromName(undefined)).toBeNull()
  })

  it('packs rows MSB- or LSB-first, and turns them over', () => {
    const mono = Uint8Array.from([1, 0, 0, 0, 0, 0, 0, 0, 0])
    expect([...packRows(mono, 9, 1)[0]]).toEqual([0x80, 0x00])
    expect([...packRows(mono, 9, 1, { lsbFirst: true })[0]]).toEqual([0x01, 0x00])
    expect([...packRows(mono, 9, 1, { rot180: true })[0]]).toEqual([0x00, 0x80])
  })
})
