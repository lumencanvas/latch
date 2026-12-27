import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({
  panners: [] as Array<{ positionX: { value: number }; positionY: { value: number }; positionZ: { value: number }; panningModel: string; rolloffFactor: number; refDistance: number; disposed: boolean }>,
  listener: {} as Record<string, { value: number }>,
}))
vi.mock('tone', () => ({
  Panner3D: class {
    positionX = { value: 0 }
    positionY = { value: 0 }
    positionZ = { value: 0 }
    panningModel: string
    rolloffFactor = 1
    refDistance = 1
    disposed = false
    constructor(o: { panningModel: string }) { this.panningModel = o.panningModel; h.panners.push(this) }
    dispose() { this.disposed = true }
  },
  getListener: () => h.listener,
}))

import spec from '@latch/engine-ts/nodes/audio/panner-3d'
import { setListenerPose } from '@latch/engine-ts/services/audio/listener'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks Tone, so its runs aren't the app's: the vector stories' (on tests/helpers/fakeAudio.ts)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

beforeEach(() => {
  resetNodeState()
  h.panners = []
  h.listener = Object.fromEntries(['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ'].map((k) => [k, { value: 0 }]))
})

describe('panner-3d (3D Panner)', () => {
  it('places a wired sound, follows its inputs, and unwires on Stop', async () => {
    const audio = { connect: vi.fn(), disconnect: vi.fn() }
    const [out] = await runFrames(spec, [{ inputs: { audio, x: 2 }, controls: { model: 'equalpower', rolloff: 2 } }], 'p1')
    const p = h.panners[0]
    expect(audio.connect).toHaveBeenCalledWith(p)
    expect([[p.positionX.value, p.positionY.value, p.positionZ.value], p.panningModel, p.rolloffFactor]).toEqual([[2, 0, -1], 'equalpower', 2])
    expect(out.get('audio')).toBe(p)
    resetNodeState()
    expect(audio.disconnect).toHaveBeenCalledWith(p)
    expect(p.disposed).toBe(true)
  })

  it('outputs nothing without a sound', async () => {
    const [out] = await runFrames(spec, [{}], 'p2')
    expect(out.get('audio')).toBeNull()
  })
})

describe('audio listener', () => {
  it('stands where the camera is and faces its target', () => {
    setListenerPose([0, 2, 5], [0, 2, 0])
    expect([h.listener.positionY.value, h.listener.positionZ.value]).toEqual([2, 5])
    expect([h.listener.forwardX.value, h.listener.forwardY.value, h.listener.forwardZ.value]).toEqual([0, 0, -1])
    expect(h.listener.upY.value).toBe(1)
  })

  it('keeps a usable up when looking straight down, and rests at the origin facing −Z', async () => {
    setListenerPose([0, 10, 0], [0, 0, 0])
    expect([h.listener.forwardY.value, h.listener.upX.value, h.listener.upY.value, h.listener.upZ.value]).toEqual([-1, 0, 0, -1])
    const { resetListener } = await import('@latch/engine-ts/services/audio/listener')
    resetListener()
    expect([h.listener.positionY.value, h.listener.forwardZ.value, h.listener.upY.value]).toEqual([0, -1, 1])
  })
})
