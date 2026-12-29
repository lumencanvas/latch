import { describe, it, expect, beforeEach } from 'vitest'
import * as THREE from 'three'
import spec from '@latch/engine-ts/nodes/characters/avatar-pose'
import { unregisterAvatar, type AvatarHandle } from '@/services/visual/avatars'
import { makeSkeletonAvatar } from '../../../../../tests/helpers/avatarSkeleton'
import { landmarks, pose } from '../../../../../tests/helpers/poseLandmarks'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

let handles: AvatarHandle[] = []
beforeEach(() => {
  resetNodeState()
  for (const h of handles) unregisterAvatar(h)
  handles = []
})

/** Landmarks from a posed skeleton, and a fresh avatar at rest to drive with them. */
function setup() {
  const posed = makeSkeletonAvatar()
  unregisterAvatar(posed.handle)
  pose(posed)
  const lms = landmarks(posed)
  posed.root.updateMatrixWorld(true)
  const a = makeSkeletonAvatar()
  handles.push(a.handle)
  return { posed, lms, a }
}

const dir = (s: ReturnType<typeof makeSkeletonAvatar>, from: string, to: string) => {
  s.root.updateMatrixWorld(true)
  return s.bones[to].getWorldPosition(new THREE.Vector3()).sub(s.bones[from].getWorldPosition(new THREE.Vector3())).normalize()
}
const angle = (q: THREE.Quaternion) => q.angleTo(new THREE.Quaternion())

async function frames(n: number, inputs: Record<string, unknown>, controls: Record<string, unknown> = {}, id = 'pose') {
  let last = new Map<string, unknown>()
  for (let i = 0; i < n; i++) [last] = await runFrames(spec, [{ inputs, controls }], id)
  return last
}

describe('avatar-pose (Body → Avatar)', () => {
  it('poses the avatar from Pose landmarks', async () => {
    const { posed, lms, a } = setup()
    const out = await frames(1, { object: a.root, worldLandmarks: lms }, { smoothing: 0, mirror: false, lean: true })
    expect(out.get('detected')).toBe(true)
    expect(out.get('object')).toBe(a.root)
    for (const [from, to] of [['leftUpperArm', 'leftLowerArm'], ['rightLowerArm', 'rightHand'], ['leftLowerLeg', 'leftFoot']]) {
      expect(dir(a, from, to).angleTo(dir(posed, from, to))).toBeLessThan(0.01)
    }
  })

  it('Mirror moves the other side, as a reflection', async () => {
    const { posed, lms, a } = setup()
    await frames(1, { object: a.root, worldLandmarks: lms }, { smoothing: 0, lean: true })
    // The posed left arm now drives its right arm, reflected across the body (x flipped).
    const want = dir(posed, 'leftUpperArm', 'leftLowerArm').multiply(new THREE.Vector3(-1, 1, 1))
    expect(dir(a, 'rightUpperArm', 'rightLowerArm').angleTo(want)).toBeLessThan(0.01)
  })

  it('smooths, and eases back to rest when nobody is in view; removing it lets go', async () => {
    const { lms, a } = setup()
    await frames(1, { object: a.root, worldLandmarks: lms }, { smoothing: 0.8, mirror: false, lean: true })
    const first = angle(a.bones.leftUpperArm.quaternion)
    await frames(30, { object: a.root, worldLandmarks: lms }, { smoothing: 0.8, mirror: false, lean: true })
    expect(first).toBeLessThan(angle(a.bones.leftUpperArm.quaternion) * 0.5)
    const gone = await frames(60, { object: a.root, worldLandmarks: [] }, { smoothing: 0.8, mirror: false, lean: true })
    expect(gone.get('detected')).toBe(false)
    expect(angle(a.bones.leftUpperArm.quaternion)).toBeLessThan(0.01)
    await frames(5, { object: a.root, worldLandmarks: lms }, { smoothing: 0, mirror: false, lean: true })
    resetNodeState()
    expect(angle(a.bones.leftUpperArm.quaternion)).toBe(0)
    expect(angle(a.bones.hips.quaternion)).toBe(0)
  })

  it('leaves parts alone when switched off, and asks for an Avatar', async () => {
    const { lms, a } = setup()
    await frames(1, { object: a.root, worldLandmarks: lms }, { smoothing: 0, legs: false, head: false })
    expect(angle(a.bones.leftUpperLeg.quaternion)).toBe(0)
    expect(angle(a.bones.head.quaternion)).toBe(0)
    expect(angle(a.bones.leftUpperArm.quaternion)).toBeGreaterThan(0.1)
    const bad = await frames(1, { object: new THREE.Group() }, {}, 'pose-2')
    expect(String(bad.get('_error'))).toMatch(/Avatar/)
  })
})
