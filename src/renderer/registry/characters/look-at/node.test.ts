import { describe, it, expect, beforeEach } from 'vitest'
import * as THREE from 'three'
import spec from '@latch/engine-ts/nodes/characters/look-at'
import { loadIk } from '@latch/engine-ts/shared/characters/ikLib'
import { unregisterAvatar, type AvatarHandle } from '@/services/visual/avatars'
import { makeSkeletonAvatar } from '../../../../../tests/helpers/avatarSkeleton'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { collectedLifecycles } from '@/engine/nodeState'

// Its runs are on avatars, which aren't native yet (the Avatar node): Look At's plain-object half
// is checked by the vector grid and native/flows/look-at.latch.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

let handles: AvatarHandle[] = []
beforeEach(async () => {
  resetNodeState()
  for (const h of handles) unregisterAvatar(h)
  handles = []
  await loadIk()
})

/** Where an object's front (+Z) points, in the world. */
const front = (o: THREE.Object3D) => new THREE.Vector3(0, 0, 1).applyQuaternion(o.getWorldQuaternion(new THREE.Quaternion()))

async function frames(n: number, inputs: Record<string, unknown>, controls: Record<string, unknown> = {}, id = 'look') {
  let last = new Map<string, unknown>()
  for (let i = 0; i < n; i++) {
    for (const l of collectedLifecycles()) l.beginFrame?.() // as the engine starts each frame
    ;[last] = await runFrames(spec, [{ inputs, controls }], id)
  }
  return last
}

describe('look-at (Look At)', () => {
  it('turns a plain object\'s front toward the point, by Amount, without piling up', async () => {
    const box = new THREE.Mesh()
    box.position.set(1, 0, 0)
    const out = await frames(30, { object: box }, { x: 1, y: 0, z: 5 })
    expect(out.get('object')).toBe(box)
    expect(front(box).angleTo(new THREE.Vector3(0, 0, 1))).toBeCloseTo(0, 5)
    await frames(30, { object: box }, { x: 6, y: 0, z: 0 })
    expect(front(box).angleTo(new THREE.Vector3(1, 0, 0))).toBeCloseTo(0, 5)
    const half = await frames(30, { object: box }, { x: 6, y: 0, z: 0, amount: 0.5 })
    expect(front(box).angleTo(new THREE.Vector3(1, 0, 0))).toBeCloseTo(Math.PI / 4, 4) // halfway from its own +Z
    expect(half.get('yaw')).toBeCloseTo(Math.PI / 2, 5)
  })

  it('follows a target object instead of X/Y/Z', async () => {
    const lamp = new THREE.Object3D()
    const ball = new THREE.Object3D()
    ball.position.set(1, 4, 2)
    await frames(2, { object: lamp, target: ball }, { x: 5, y: 0, z: 0 })
    expect(front(lamp).angleTo(ball.position.clone().normalize())).toBeCloseTo(0, 5)
  })

  it('turns an avatar\'s head over chest, neck and head toward the point, steady frame after frame', async () => {
    const a = makeSkeletonAvatar()
    handles.push(a.handle)
    const yaws: number[] = []
    for (let i = 0; i < 4; i++) {
      const out = await frames(20, { object: a.root }, { x: 2, y: 1.55, z: 2 })
      yaws.push(out.get('yaw') as number)
      expect(out.get('behind')).toBe(false)
    }
    expect(yaws[0]).toBeCloseTo(Math.PI / 4, 1) // to its left (+X), 45°
    for (const y of yaws) expect(y).toBeCloseTo(yaws[0], 6)
    const head = front(a.bones.head)
    expect(Math.atan2(head.x, head.z)).toBeCloseTo(Math.PI / 4, 1)
    expect(a.bones.chest.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.01) // the chest takes a share
  })

  it('says when the point is behind, and puts the head back when it goes', async () => {
    const a = makeSkeletonAvatar()
    handles.push(a.handle)
    const out = await frames(5, { object: a.root }, { x: 0.2, y: 1.5, z: -3 })
    expect(out.get('behind')).toBe(true)
    resetNodeState()
    for (const n of ['chest', 'neck', 'head']) expect(a.bones[n].quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0, 6)
  })
})
