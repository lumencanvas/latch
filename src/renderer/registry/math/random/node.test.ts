import { describe, it, expect, beforeEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/math/random'
import { dealShuffle, parseWeights, pickWeighted, seededStream, walkStep } from '@latch/engine-ts/nodes/math/random/logic'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

beforeEach(() => resetNodeState())

const results = async (frames: Array<{ inputs?: Record<string, unknown>; controls?: Record<string, unknown> }>, id: string) =>
  (await runFrames(spec, frames, id)).map((o) => [o.get('result') as number, o.get('index') as number])

describe('random (Random) uniform: unchanged', () => {
  it('a connected seed makes it deterministic (same seed → same value)', async () => {
    const [[a]] = await results([{ inputs: { seed: 7 } }], 'u1')
    const [[b]] = await results([{ inputs: { seed: 7 } }], 'u2')
    const [[c]] = await results([{ inputs: { seed: 8 } }], 'u3')
    expect(a).toBe(b)
    expect(a).not.toBe(c)
  })

  it('stays within [min, max), seeded or not', async () => {
    for (const s of [0, 1, 2, 3, 42, 99]) {
      const [[v]] = await results([{ inputs: { seed: s }, controls: { min: 10, max: 20 } }], `u-s${s}`)
      expect(v).toBeGreaterThanOrEqual(10)
      expect(v).toBeLessThan(20)
    }
    const many = await results(Array.from({ length: 50 }, () => ({ controls: { min: -5, max: 5 } })), 'u4')
    for (const [v] of many) expect(v >= -5 && v < 5).toBe(true)
  })

  it('holds a draw on-trigger, and gives the index of a whole number', async () => {
    const r = await results([
      { controls: { mode: 'on-trigger', integer: true, min: 3, max: 9 } },
      { controls: { mode: 'on-trigger', integer: true, min: 3, max: 9 } },
    ], 'u5')
    expect(r[0]).toEqual(r[1])
    expect(r[0][1]).toBe(r[0][0] - 3)
  })
})

describe('random kinds', () => {
  it('Walk starts in the middle, moves at most Step size and stays inside', async () => {
    const frames = Array.from({ length: 200 }, () => ({ controls: { kind: 'walk', min: 0, max: 1, step: 0.05 } }))
    const r = (await results(frames, 'w1')).map(([v]) => v)
    expect(r[0]).toBe(0.5)
    for (let i = 1; i < r.length; i++) {
      expect(Math.abs(r[i] - r[i - 1])).toBeLessThanOrEqual(0.05 + 1e-9)
      expect(r[i] >= 0 && r[i] <= 1).toBe(true)
    }
    expect(walkStep(0.98, 0.1, 0, 1, 1, false)).toBeCloseTo(0.92) // bounces off the top
  })

  it('Shuffle deals every value once before any repeats, and never repeats across decks', async () => {
    const frames = Array.from({ length: 30 }, () => ({ controls: { kind: 'shuffle', min: 1, max: 6 } }))
    const r = (await results(frames, 's1')).map(([v]) => v)
    for (let d = 0; d < 5; d++) expect([...r.slice(d * 6, d * 6 + 6)].sort()).toEqual([1, 2, 3, 4, 5, 6])
    for (let i = 1; i < r.length; i++) expect(r[i]).not.toBe(r[i - 1])
    const deck: number[] = []
    expect(dealShuffle(deck, 1, -1, Math.random)).toBe(0)
  })

  it('Weighted follows the weights, from the control or a wired array', async () => {
    const counts = [0, 0, 0]
    const frames = Array.from({ length: 3000 }, () => ({ controls: { kind: 'weighted', weights: '6, 3, 1' } }))
    for (const [v, i] of await results(frames, 'g1')) {
      expect(v).toBe(i) // Min 0 + index
      counts[i]++
    }
    expect(counts[0] / 3000).toBeGreaterThan(0.53)
    expect(counts[0] / 3000).toBeLessThan(0.67)
    expect(counts[2] / 3000).toBeLessThan(0.15)
    const wired = await results([{ inputs: { weights: [0, 0, 5] }, controls: { kind: 'weighted', min: 10 } }], 'g2')
    expect(wired[0]).toEqual([12, 2])
    expect(parseWeights('1, x, -2;3')).toEqual([1, 0, 0, 3])
    expect(pickWeighted([0, 0], 0.5)).toBe(-1)
  })

  it('a wired seed makes a kind repeat the same sequence', async () => {
    const frames = Array.from({ length: 12 }, () => ({ inputs: { seed: 5 }, controls: { kind: 'shuffle', min: 0, max: 5 } }))
    expect(await results(frames, 'q1')).toEqual(await results(frames, 'q2'))
    const a = seededStream(1)
    const b = seededStream(1)
    expect([a(), a()]).toEqual([b(), b()])
  })

  it('on-trigger holds the kind\'s value until the trigger fires', async () => {
    const c = { kind: 'shuffle', min: 0, max: 9, mode: 'on-trigger' }
    const r = await results([{ controls: c }, { controls: c }, { controls: c, inputs: { trigger: 1 } }], 't1')
    expect(r[1]).toEqual(r[0])
    expect(r[2][0]).not.toBe(r[0][0])
  })
})
