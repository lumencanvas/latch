import { describe, it, expect, beforeEach, vi } from 'vitest'

const release = vi.fn()
const hold = vi.fn(() => release)
vi.mock('@/services/output/wakeLock', () => ({ holdScreenAwake: () => hold() }))

import spec from '@latch/engine-ts/nodes/outputs/main-output'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// Its wake lock is a mock of its own, not the scripted network: the stories in node.vectors.ts are
// what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

beforeEach(() => {
  resetNodeState()
  hold.mockClear()
  release.mockClear()
})

describe('main-output (Main Output) keep screen awake', () => {
  it('holds the wake lock once while on, and lets go when turned off', async () => {
    await runFrames(spec, [{ controls: { keepAwake: true } }, { controls: { keepAwake: true } }], 'o1')
    expect(hold).toHaveBeenCalledTimes(1)
    await runFrames(spec, [{ controls: { keepAwake: false } }], 'o1')
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('lets go when the flow stops or the node is deleted, and is off by default', async () => {
    await runFrames(spec, [{ controls: { keepAwake: true } }], 'o2')
    resetNodeState()
    expect(release).toHaveBeenCalledTimes(1)
    await runFrames(spec, [{}], 'o3')
    expect(hold).toHaveBeenCalledTimes(1)
  })
})
