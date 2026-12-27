import { describe, it, expect, beforeEach } from 'vitest'
import * as THREE from 'three'
import spec from '@latch/engine-ts/nodes/characters/reach'
import { loadIk } from '@latch/engine-ts/shared/characters/ikLib'
import { unregisterAvatar, type AvatarHandle } from '@/services/visual/avatars'
import { makeSkeletonAvatar } from '../../../../../tests/helpers/avatarSkeleton'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { collectedLifecycles } from '@/engine/nodeState'

let handles: AvatarHandle[] = []
beforeEach(async () => {
  resetNodeState()
  for (const h of handles) unregisterAvatar(h)
  handles = []
  await loadIk()
})

async function frames(n: number, inputs: Record<string, unknown>, controls: Record<string, unknown> = {}, id = 'reach') {
  let last = new Map<string, unknown>()
  for (let i = 0; i < n; i++) {
    for (const l of collectedLifecycles()) l.beginFrame?.() // as the engine starts each frame
    ;[last] = await runFrames(spec, [{ inputs, controls }], id)
  }
  return last
}

const handAt = (a: ReturnType<typeof makeSkeletonAvatar>, side: string) => {
  a.root.updateMatrixWorld(true)
  return a.bones[`${side}Hand`].getWorldPosition(new THREE.Vector3())
}

describe('reach (Reach)', () => {
  it('puts the hand on a point in front, in the avatar\'s own space, and keeps it there', async () => {
    const a = makeSkeletonAvatar()
    handles.push(a.handle)
    a.root.position.set(2, 0, 0) // the point moves with the avatar
    const point = new THREE.Vector3(2 - 0.25, 1.3, 0.35)
    for (let i = 0; i < 3; i++) {
      const out = await frames(10, { object: a.root }, { arm: 'right', x: -0.25, y: 1.3, z: 0.35 })
      expect(out.get('reached')).toBe(true)
      expect(handAt(a, 'right').distanceTo(point)).toBeLessThan(0.01)
    }
    // The elbow bends down, as an arm does.
    expect(a.bones.rightLowerArm.getWorldPosition(new THREE.Vector3()).y).toBeLessThan(1.3)
    expect(a.bones.leftUpperArm.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0, 6) // the other arm stays
  })

  it('a target object, out of reach, and Weight', async () => {
    const a = makeSkeletonAvatar()
    handles.push(a.handle)
    const far = new THREE.Object3D()
    far.position.set(3, 1.3, 3)
    const out = await frames(3, { object: a.root, target: far }, { arm: 'left' })
    expect(out.get('reached')).toBe(false)
    const toward = handAt(a, 'left').clone().sub(a.bones.leftUpperArm.getWorldPosition(new THREE.Vector3())).normalize()
    expect(toward.angleTo(far.position.clone().sub(a.bones.leftUpperArm.getWorldPosition(new THREE.Vector3())).normalize())).toBeLessThan(0.05)

    resetNodeState()
    const rest = handAt(a, 'left').clone()
    await frames(5, { object: a.root }, { arm: 'left', x: 0.25, y: 1.3, z: 0.35, weight: 0 })
    expect(handAt(a, 'left').distanceTo(rest)).toBeLessThan(1e-6)
    await frames(5, { object: a.root }, { arm: 'left', x: 0.25, y: 1.3, z: 0.35, weight: 0.5 })
    const halfway = handAt(a, 'left')
    expect(halfway.distanceTo(rest)).toBeGreaterThan(0.05)
    expect(halfway.distanceTo(new THREE.Vector3(0.25, 1.3, 0.35))).toBeGreaterThan(0.05)
  })

  it('lets the arm go when removed, and asks for an Avatar', async () => {
    const a = makeSkeletonAvatar()
    handles.push(a.handle)
    await frames(3, { object: a.root }, { x: -0.25, y: 1.3, z: 0.35 })
    resetNodeState()
    for (const n of ['rightUpperArm', 'rightLowerArm']) expect(a.bones[n].quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0, 6)
    const out = await frames(1, { object: new THREE.Group() }, {}, 'reach-2')
    expect(String(out.get('_error'))).toMatch(/Avatar/)
  })

  it('switching Arm lets the old arm go', async () => {
    const a = makeSkeletonAvatar()
    handles.push(a.handle)
    await frames(3, { object: a.root }, { arm: 'right', x: -0.25, y: 1.3, z: 0.35 })
    expect(a.bones.rightUpperArm.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.1)
    await frames(3, { object: a.root }, { arm: 'left', x: 0.25, y: 1.3, z: 0.35 })
    expect(a.bones.rightUpperArm.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0, 6)
    await frames(1, {}, { arm: 'left' }) // unwired
    expect(a.bones.leftUpperArm.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0, 6)
  })
})
