import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({
  panners: [] as Array<{ pos: number[]; panningModel: string; rolloffFactor: number; refDistance: number; disposed: boolean }>,
  listener: {} as Record<string, { value: number }>,
}))
vi.mock('tone', () => ({
  Panner3D: class {
    pos: number[] = []
    panningModel: string
    rolloffFactor = 1
    refDistance = 1
    disposed = false
    constructor(o: { panningModel: string }) { this.panningModel = o.panningModel; h.panners.push(this) }
    setPosition(x: number, y: number, z: number) { this.pos = [x, y, z] }
    dispose() { this.disposed = true }
  },
  getListener: () => h.listener,
}))

import spec from './node'
import { setListenerPose } from '@/services/audio/listener'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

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
    expect([p.pos, p.panningModel, p.rolloffFactor]).toEqual([[2, 0, -1], 'equalpower', 2])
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
})
