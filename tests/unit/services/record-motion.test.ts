/** Record motion (parity plan 8.3): recording, thinning, looping, sanitising. */
import { describe, it, expect } from 'vitest'
import { MotionRecorder, sampleMotion, sanitizeMotions, thinPoints, MAX_POINTS } from '@/services/input/recordMotion'

describe('a recorded motion', () => {
  it('starts when the control first moves, and loops for as long as it was recorded', () => {
    const r = new MotionRecorder('n', 'freq', 0.5)
    r.feed(10, 0.5)
    r.feed(11, 0.5) // still, before moving: not part of the loop
    expect(r.started).toBe(false)
    r.feed(12, 0.6)
    r.feed(13, 1)
    r.feed(14, 0)
    const m = r.finish(16, 'm1')!
    expect(m.length).toBe(4)
    expect(m.points[0]).toEqual([0, 0.6]) // the first move starts the loop
    expect(sampleMotion(m, 1)).toBeCloseTo(1)
    expect(sampleMotion(m, 1.5)).toBeCloseTo(0.5) // joined in a straight line
    expect(sampleMotion(m, 3)).toBe(0) // holds after the last point, to the loop's end
    expect(sampleMotion(m, 5)).toBeCloseTo(1) // and wraps
    expect(sampleMotion(m, -3)).toBeCloseTo(1)
  })

  it('a control that never moved records nothing; steppy controls hold each value', () => {
    const still = new MotionRecorder('n', 'c', 3)
    still.feed(0, 3)
    expect(still.finish(5, 'x')).toBeNull()
    const steps = new MotionRecorder('n', 'mode', 0, true)
    steps.feed(0, 0)
    steps.feed(1, 2)
    steps.feed(2, 5)
    const m = steps.finish(3, 's')!
    expect(m.length).toBe(2)
    expect(sampleMotion(m, 0.5)).toBe(2) // held, not 3.5
    expect(sampleMotion(m, 1.5)).toBe(5)
  })

  it('thins a smooth sweep to a few points without moving it', () => {
    const pts: Array<[number, number]> = []
    for (let i = 0; i <= 600; i++) pts.push([i / 60, i < 300 ? i / 300 : 2 - i / 300]) // up then down
    const thin = thinPoints(pts, 0.002)
    expect(thin.length).toBeLessThan(6)
    for (const t of [0.7, 3.3, 5, 8.1]) expect(sampleMotion({ points: thin, length: 10 }, t)).toBeCloseTo(sampleMotion({ points: pts, length: 10 }, t), 2)
  })

  it('takes only well-formed motions from a file', () => {
    const ok = { id: 'm1', nodeId: 'a_b', controlId: 'freq', points: [[0, 1], [0.5, 2]], length: 1 }
    const out = sanitizeMotions([
      ok,
      { ...ok, id: 'bad id!' },
      { ...ok, id: 'm2', points: [[0, 1], [0.4, 'x'], [0.2, 3], [0.1, 5], [9, 1]] }, // drops the bad, the out of order, past the end
      { ...ok, id: 'm3', length: 1e9, points: Array.from({ length: MAX_POINTS + 50 }, (_, i) => [i / 10, i]) },
      'nope',
    ])
    expect(out.map((m) => m.id)).toEqual(['m1', 'm2', 'm3'])
    expect(out[1].points).toEqual([[0, 1], [0.2, 3]])
    expect(out[2].length).toBe(600)
    expect(out[2].points.length).toBe(MAX_POINTS)
    expect(sanitizeMotions({})).toEqual([])
  })
})
