import { describe, it, expect } from 'vitest'
import { Object3D, Quaternion, Vector3 } from 'three'
import { PoseLayer } from '@latch/engine-ts/services/visual/poseLayer'
import { collectedLifecycles } from '@/engine/nodeState'

const nextFrame = () => { for (const l of collectedLifecycles()) l.beginFrame?.() }
const finite = (q: Quaternion) => [q.x, q.y, q.z, q.w].every(Number.isFinite)

describe('PoseLayer', () => {
  it("drops an addition that isn't finite, and the bone takes the next one as usual", () => {
    const bone = new Object3D()
    const pose = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.3)
    bone.quaternion.copy(pose)
    const layer = new PoseLayer()

    nextFrame()
    layer.begin([bone])
    bone.quaternion.premultiply(new Quaternion(NaN, NaN, NaN, NaN))
    layer.end([bone])
    expect(finite(bone.quaternion)).toBe(true)
    expect(bone.quaternion.angleTo(pose)).toBeCloseTo(0, 6)

    const turn = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.2)
    for (let i = 0; i < 3; i++) {
      nextFrame()
      layer.begin([bone])
      bone.quaternion.premultiply(turn)
      layer.end([bone])
    }
    expect(bone.quaternion.angleTo(turn.clone().multiply(pose))).toBeCloseTo(0, 6) // added once, not piled up
  })
})
