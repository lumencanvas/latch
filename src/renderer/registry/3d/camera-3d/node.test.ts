import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ poses: [] as unknown[], resets: 0 }))
vi.mock('@latch/engine-ts/services/audio/listener', () => ({
  setListenerPose: (p: unknown, t: unknown) => h.poses.push([p, t]),
  resetListener: () => { h.resets++ },
}))
vi.mock('@/services/visual/ThreeRenderer', () => ({ getThreeRenderer: () => ({ getOrCreateCamera: () => ({}) }) }))

import spec from '@latch/engine-ts/nodes/3d/camera-3d'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks the 3D renderer, so its runs aren't the app's: the vector grid's are what the native
// replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

beforeEach(() => {
  resetNodeState()
  h.poses = []
  h.resets = 0
})

describe('camera-3d audio listener', () => {
  it('moves the listener while on, and lets it go when turned off or on Stop', async () => {
    await runFrames(spec, [{ controls: { audioListener: true, posZ: 5 } }], 'c1')
    expect(h.poses).toHaveLength(1)
    await runFrames(spec, [{ controls: { audioListener: false } }], 'c1')
    expect(h.resets).toBe(1)
    await runFrames(spec, [{ controls: { audioListener: false } }], 'c1')
    expect(h.resets).toBe(1) // only once
    await runFrames(spec, [{ controls: { audioListener: true } }], 'c1')
    resetNodeState()
    expect(h.resets).toBe(2)
  })
})
