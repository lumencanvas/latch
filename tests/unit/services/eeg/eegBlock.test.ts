import { describe, it, expect } from 'vitest'
import { EegAligner, isEegBlock } from '@latch/engine-ts/services/eeg/eegBlock'

const pkt = (counter: number, base: number) => Array.from({ length: 3 }, (_, i) => base + counter * 10 + i)
const arr = (a: Float32Array) => Array.from(a)

describe('EegAligner', () => {
  it('lets an instant out only once every channel has it', () => {
    const a = new EegAligner(2)
    a.push(0, 1, pkt(1, 0))
    expect(a.take().map(arr)).toEqual([[], []])
    a.push(1, 1, pkt(1, 1000))
    expect(a.take().map(arr)).toEqual([[10, 11, 12], [1010, 1011, 1012]])
    expect(a.take().map(arr)).toEqual([[], []]) // taken
  })

  it('keeps counter order when channels arrive interleaved and out of order', () => {
    const a = new EegAligner(2)
    a.push(0, 1, pkt(1, 0)); a.push(0, 2, pkt(2, 0))
    a.push(1, 2, pkt(2, 1000)) // 2 is complete before 1: it waits
    expect(a.take()[0].length).toBe(0)
    a.push(1, 1, pkt(1, 1000))
    expect(a.take().map(arr)).toEqual([[10, 11, 12, 20, 21, 22], [1010, 1011, 1012, 1020, 1021, 1022]])
  })

  it('drops an instant lost on one channel, so channels never slide', () => {
    const a = new EegAligner(2, 4)
    a.push(0, 1, pkt(1, 0)) // channel 1 never sends counter 1
    for (let c = 2; c <= 7; c++) { a.push(0, c, pkt(c, 0)); a.push(1, c, pkt(c, 1000)) }
    const [x, y] = a.take().map(arr)
    expect(x.length).toBe(y.length)
    expect(x[0]).toBe(20)
    x.forEach((v, i) => expect(y[i] - v).toBe(1000)) // the same instant on both
  })

  it('follows the counter across its 16-bit wrap', () => {
    const a = new EegAligner(1)
    a.push(0, 65535, [1]); a.push(0, 0, [2]); a.push(0, 1, [3])
    expect(arr(a.take()[0])).toEqual([1, 2, 3])
  })

  it('resyncs when the counter jumps (a restart, or one stray packet)', () => {
    const a = new EegAligner(2)
    const both = (n: number) => { a.push(0, n, [n]); a.push(1, n, [n]) }
    for (let n = 30000; n < 30004; n++) both(n)
    expect(a.take()[0]).toHaveLength(4)
    for (let n = 0; n < 10; n++) both(n) // the counter restarted
    expect(a.take()[0]).toHaveLength(10)
    a.push(0, 20000, [9]) // one stray packet
    for (let n = 10; n < 20; n++) both(n)
    expect(a.take()[0].length).toBeGreaterThanOrEqual(9) // back within a packet, not ~25 minutes
  })

  it('keeps at most maxReady samples between takes', () => {
    const a = new EegAligner(1, 16, 5)
    for (let c = 0; c < 4; c++) a.push(0, c, [c, c])
    expect(arr(a.take()[0])).toEqual([1, 2, 2, 3, 3])
  })
})

describe('isEegBlock', () => {
  it('accepts a block and rejects the near misses', () => {
    const ok = { kind: 'eeg', fs: 256, channels: ['A', 'B'], data: [new Float32Array(3), new Float32Array(3)] }
    expect(isEegBlock(ok)).toBe(true)
    expect(isEegBlock({ ...ok, data: [new Float32Array(3), new Float32Array(2)] })).toBe(false)
    expect(isEegBlock({ ...ok, channels: ['A'] })).toBe(false)
    expect(isEegBlock({ ...ok, fs: 0 })).toBe(false)
    expect(isEegBlock({ ...ok, data: [[1, 2, 3], [1, 2, 3]] })).toBe(false)
    expect(isEegBlock(null)).toBe(false)
    expect(isEegBlock(42)).toBe(false)
  })
})
