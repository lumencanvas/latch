import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ made: [] as Array<{ type: string; volume: { value: number }; stopped: boolean; disposed: boolean }> }))
vi.mock('tone', () => ({
  Noise: class {
    volume = { value: 0 }
    stopped = false
    disposed = false
    constructor(public type: string) { h.made.push(this) }
    start() { return this }
    stop() { this.stopped = true }
    dispose() { this.disposed = true }
  },
}))

import spec from './node'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

beforeEach(() => {
  resetNodeState()
  h.made = []
})

describe('audio-noise (Noise (audio))', () => {
  it('plays the chosen colour at a level, silent when off, and stops on Stop', async () => {
    const [out] = await runFrames(spec, [{ controls: { color: 'pink', level: 0.5 } }], 'n1')
    expect(out.get('audio')).toBe(h.made[0])
    expect(h.made[0].type).toBe('pink')
    expect(h.made[0].volume.value).toBeCloseTo(-6.02, 1)
    await runFrames(spec, [{ controls: { color: 'brown', gate: false } }], 'n1')
    expect([h.made[0].type, h.made[0].volume.value]).toEqual(['brown', -Infinity])
    resetNodeState()
    expect([h.made[0].stopped, h.made[0].disposed]).toEqual([true, true])
  })
})
