import { describe, it, expect } from 'vitest'
import { followLevel, spectrumBands } from '@latch/engine-ts/nodes/audio/audio-analyzer'

describe('audio-analyzer envelope follower', () => {
  it('passes the level through with no attack or release', () => {
    expect(followLevel(-40, -10, 0.016, 0, 0)).toBe(-10)
    expect(followLevel(-10, -Infinity, 0.016, 0, 0)).toBe(-100)
  })

  it('rises with the attack and falls with the release', () => {
    const up = followLevel(-60, 0, 0.1, 0.1, 1) // one time constant: ~63% of the way
    expect(up).toBeCloseTo(-60 + 60 * (1 - Math.exp(-1)), 5)
    const down = followLevel(0, -60, 0.1, 0.1, 1)
    expect(down).toBeGreaterThan(-10) // the long release falls slowly
    expect(followLevel(NaN, -20, 0.1, 0.1, 1)).toBe(-20) // first reading starts there
  })

  it('still splits a spectrum into bands', () => {
    expect(spectrumBands(new Array(128).fill(-20), 8).every((v) => v === 1)).toBe(true)
  })
})
