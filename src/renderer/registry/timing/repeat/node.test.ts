import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import spec from '@latch/engine-ts/nodes/timing/repeat'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

let now = 0
beforeEach(() => {
  resetNodeState()
  now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
})
afterEach(() => {
  vi.restoreAllMocks()
})

/** Frames 16 ms apart; `inputsAt(i)` sets each frame's inputs. */
async function run(n: number, controls: Record<string, unknown>, inputsAt: (i: number) => Record<string, unknown>, id: string) {
  const out: Array<Map<string, unknown>> = []
  for (let i = 0; i < n; i++) {
    now = i * 16
    out.push((await runFrames(spec, [{ controls, inputs: inputsAt(i), frameCount: i }], id))[0])
  }
  return out
}
const firesAt = (out: Array<Map<string, unknown>>, port: string) => out.flatMap((o, i) => (o.get(port) === 1 ? [i] : []))

describe('repeat (Repeat)', () => {
  it('fires Count times, Spacing frames apart, then Done once', async () => {
    const out = await run(20, { count: 3, spacing: 4, unit: 'frames' }, (i) => ({ trigger: i === 0 ? 1 : 0 }), 'r1')
    expect(firesAt(out, 'trigger')).toEqual([0, 4, 8])
    expect(out.filter((o) => o.get('trigger') === 1).map((o) => o.get('index'))).toEqual([0, 1, 2])
    expect(firesAt(out, 'done')).toEqual([9])
    expect(out[8].get('active')).toBe(true)
    expect(out[9].get('active')).toBe(false)
  })

  it('spaces by milliseconds, never closer than 2 frames', async () => {
    const ms = await run(20, { count: 3, spacing: 50 }, (i) => ({ trigger: i === 0 ? 1 : 0 }), 'r2')
    expect(firesAt(ms, 'trigger')).toEqual([0, 4, 8]) // 0, 64, 128 ms (16 ms frames)
    const zero = await run(10, { count: 3, spacing: 0 }, (i) => ({ trigger: i === 0 ? 1 : 0 }), 'r3')
    expect(firesAt(zero, 'trigger')).toEqual([0, 2, 4]) // each its own rising edge
  })

  it('a new trigger restarts the burst; Stop ends it with Done', async () => {
    const restart = await run(20, { count: 3, spacing: 4, unit: 'frames' }, (i) => ({ trigger: i === 0 || i === 6 ? 1 : 0 }), 'r4')
    expect(firesAt(restart, 'trigger')).toEqual([0, 4, 6, 10, 14])
    const stopped = await run(20, { count: 5, spacing: 4, unit: 'frames' }, (i) => ({ trigger: i === 0 ? 1 : 0, stop: i === 5 ? 1 : 0 }), 'r5')
    expect(firesAt(stopped, 'trigger')).toEqual([0, 4])
    expect(firesAt(stopped, 'done')).toEqual([6])
  })
})
