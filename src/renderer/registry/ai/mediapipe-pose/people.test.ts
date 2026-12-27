import { describe, expect, it } from 'vitest'
import { HOLD_SECONDS, PeopleTracker } from '@latch/engine-ts/nodes/ai/mediapipe-pose/people'

/** A body whose torso is centred on x, 0.2 tall. */
const body = (x: number, y = 0.5) =>
  Array.from({ length: 33 }, (_, i) => ({ x: x + (i % 2 ? 0.04 : -0.04), y: i < 23 ? y - 0.1 : y + 0.1, z: 0 }))

const ids = (t: PeopleTracker, xs: number[], now: number, max = 4) => {
  const b = xs.map((x) => body(x))
  return t.update(b, b, max, now).map((p) => [p.id, Number(p.x.toFixed(2))])
}

describe('PeopleTracker', () => {
  it('keeps ids when MediaPipe lists the same people in another order', () => {
    const t = new PeopleTracker()
    expect(ids(t, [0.2, 0.7], 0)).toEqual([[0, 0.2], [1, 0.7]])
    expect(ids(t, [0.68, 0.22], 0.03)).toEqual([[0, 0.22], [1, 0.68]])
  })

  it('keeps the second id when the first person leaves, and reuses the free one', () => {
    const t = new PeopleTracker()
    ids(t, [0.2, 0.7], 0)
    expect(ids(t, [0.7], 0.1)).toEqual([[1, 0.7]])
    ids(t, [0.7], 0.9)
    expect(ids(t, [0.7, 0.4], 0.1 + HOLD_SECONDS + 0.5)).toEqual([[0, 0.4], [1, 0.7]])
  })

  it('gives someone lost for a moment their id back', () => {
    const t = new PeopleTracker()
    ids(t, [0.2, 0.7], 0)
    ids(t, [0.7], 0.3)
    expect(ids(t, [0.7, 0.21], 0.6)).toEqual([[0, 0.21], [1, 0.7]])
  })

  it('counts one person reported twice once, and never passes the limit', () => {
    const t = new PeopleTracker()
    expect(ids(t, [0.5, 0.51], 0)).toEqual([[0, 0.5]])
    expect(ids(new PeopleTracker(), [0.1, 0.5, 0.9], 0, 2)).toHaveLength(2)
  })

  it('skips a body without all its points', () => {
    expect(new PeopleTracker().update([[{ x: 0, y: 0, z: 0 }]], [[]], 4, 0)).toEqual([])
  })
})
