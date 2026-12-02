import { describe, it, expect } from 'vitest'
import { costReport, formatMs, SMOOTHING } from '@/services/perf/nodeCosts'

const label = (id: string) => id.toUpperCase()

describe('node costs (Performance view)', () => {
  it('ranks nodes by smoothed time, with their share of the frame budget', () => {
    const ema = new Map<string, number>()
    const r = costReport([['a', 1], ['b', 8], ['c', 0.2]], label, 60, ema)
    expect(r.rows.map((x) => x.nodeId)).toEqual(['b', 'a', 'c'])
    expect(r.budgetMs).toBeCloseTo(16.67, 1)
    expect(r.rows[0]).toMatchObject({ label: 'B', ms: 8 })
    expect(r.rows[0].share).toBeCloseTo(8 / (1000 / 60), 5)
    expect(r.totalMs).toBeCloseTo(9.2, 5)
  })

  it('smooths a spike instead of jumping, and forgets nodes that are gone', () => {
    const ema = new Map<string, number>()
    costReport([['a', 2], ['b', 1]], label, 60, ema)
    const r = costReport([['a', 12]], label, 60, ema)
    expect(r.rows[0].ms).toBeCloseTo(2 + (12 - 2) * SMOOTHING, 5)
    expect(ema.has('b')).toBe(false)
  })

  it('keeps the list short, and ignores bad readings', () => {
    const ema = new Map<string, number>()
    const times: Array<[string, number]> = Array.from({ length: 20 }, (_, i) => [`n${i}`, i])
    times.push(['bad', Number.NaN])
    const r = costReport(times, label, 30, ema, 5)
    expect(r.rows.map((x) => x.nodeId)).toEqual(['n19', 'n18', 'n17', 'n16', 'n15'])
    expect(ema.get('bad')).toBe(0)
  })

  it('formats times readably', () => {
    expect(formatMs(0.123)).toBe('0.12 ms')
    expect(formatMs(3.456)).toBe('3.5 ms')
    expect(formatMs(23.4)).toBe('23 ms')
  })
})
