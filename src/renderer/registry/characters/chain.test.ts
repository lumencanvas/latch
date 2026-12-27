import { describe, it, expect, beforeEach } from 'vitest'
import * as THREE from 'three'
import alive, { loadPresence } from '@latch/engine-ts/nodes/characters/avatar-presence'
import lookAt from '@latch/engine-ts/nodes/characters/look-at'
import reach from '@latch/engine-ts/nodes/characters/reach'
import bodyPose from '@latch/engine-ts/nodes/characters/avatar-pose'
import { landmarks } from '../../../../tests/helpers/poseLandmarks'
import { loadIk } from '@latch/engine-ts/shared/characters/ikLib'
import { unregisterAvatar, type AvatarHandle } from '@/services/visual/avatars'
import { collectedLifecycles } from '@/engine/nodeState'
import { makeSkeletonAvatar } from '../../../../tests/helpers/avatarSkeleton'
import { runNode, resetNodeState } from '../../../../tests/helpers/testNode'
import type { NodeSpec } from '@/engine/defineNode'

// Its runs are on avatars, which aren't native yet (the Avatar node): Look At's plain-object half
// is checked by the vector grid and native/flows/look-at.latch.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

/**
 * Character nodes chained on one avatar, as a flow wires them (Avatar → Alive → Look At → Reach),
 * run frame by frame the way the engine does (begin-of-frame hooks, then each node in order). Two
 * nodes that add to the same bone must not pile up each other's additions.
 */
let handles: AvatarHandle[] = []
beforeEach(async () => {
  resetNodeState()
  for (const h of handles) unregisterAvatar(h)
  handles = []
  await Promise.all([loadPresence(), loadIk()])
})

let frameNo = 0
async function frame(chain: Array<[NodeSpec, string, Record<string, unknown>]>, object: unknown): Promise<void> {
  frameNo++
  for (const l of collectedLifecycles()) l.beginFrame?.()
  for (const [spec, id, controls] of chain) await runNode(spec, { nodeId: id, inputs: { object }, controls, frameCount: frameNo, deltaTime: 1 / 60 })
  for (const l of collectedLifecycles()) l.endFrame?.()
}

const angle = (q: THREE.Quaternion) => q.angleTo(new THREE.Quaternion())
const yawOf = (o: THREE.Object3D) => new THREE.Euler().setFromQuaternion(o.quaternion, 'YXZ').y

describe('character nodes chained on one avatar', () => {
  it('Alive breathing and Look At turning the same chest stay bounded', async () => {
    const a = makeSkeletonAvatar()
    handles.push(a.handle)
    const chain: Array<[NodeSpec, string, Record<string, unknown>]> = [
      [alive, 'alive', { look: false }],
      [lookAt, 'look', { x: 2, y: 1.55, z: 2 }],
    ]
    const pitches: number[] = []
    for (let i = 0; i < 120; i++) {
      await frame(chain, a.root)
      pitches.push(new THREE.Euler().setFromQuaternion(a.bones.chest.quaternion, 'YXZ').x)
    }
    // Both add to the chest: it still breathes (its pitch rises and falls) while it is turned.
    expect(Math.max(...pitches) - Math.min(...pitches)).toBeGreaterThan(0.005)
    const chest1 = yawOf(a.bones.chest)
    for (let i = 0; i < 120; i++) await frame(chain, a.root)
    // The chest's share of a 45° look is small, and the same two seconds later.
    expect(Math.abs(chest1)).toBeLessThan(0.3)
    expect(yawOf(a.bones.chest)).toBeCloseTo(chest1, 2)
    expect(angle(a.bones.chest.quaternion)).toBeLessThan(0.3)
  })

  it('Alive looking around and Look At on the same head stay bounded', async () => {
    const a = makeSkeletonAvatar()
    handles.push(a.handle)
    const chain: Array<[NodeSpec, string, Record<string, unknown>]> = [
      [alive, 'alive', { lookX: -2, lookZ: 1 }],
      [lookAt, 'look', { x: 2, y: 1.55, z: 2 }],
    ]
    for (let i = 0; i < 300; i++) {
      await frame(chain, a.root)
      expect(angle(a.bones.head.quaternion)).toBeLessThan(1.5)
      expect(angle(a.bones.neck.quaternion)).toBeLessThan(1.5)
    }
  })

  it('Reach after Alive and Look At keeps the hand on the point', async () => {
    const a = makeSkeletonAvatar()
    handles.push(a.handle)
    const chain: Array<[NodeSpec, string, Record<string, unknown>]> = [
      [alive, 'alive', {}],
      [lookAt, 'look', { x: -1, y: 1.3, z: 2 }],
      [reach, 'reach', { x: -0.25, y: 1.3, z: 0.35 }],
    ]
    for (let t = 0; t < 2; t++) {
      for (let i = 0; i < 97; i++) await frame(chain, a.root) // odd counts: a slow spin can't land back on zero by luck
      a.root.updateMatrixWorld(true)
      expect(a.bones.rightHand.getWorldPosition(new THREE.Vector3()).distanceTo(new THREE.Vector3(-0.25, 1.3, 0.35))).toBeLessThan(0.01)
      expect(Math.abs(yawOf(a.bones.chest))).toBeLessThan(0.3)
    }
  })

  it('Body → Avatar smoothing does not multiply what Look At adds after it', async () => {
    const a = makeSkeletonAvatar()
    handles.push(a.handle)
    const lms = landmarks(a) // the rest pose
    const chain: Array<[NodeSpec, string, Record<string, unknown>]> = [
      [bodyPose, 'body', { smoothing: 0.9, mirror: false }],
      [lookAt, 'look', { x: 2, y: 1.55, z: 2 }],
    ]
    for (let i = 0; i < 120; i++) {
      frameNo++
      for (const l of collectedLifecycles()) l.beginFrame?.()
      await runNode(chain[0][0], { nodeId: 'body', inputs: { object: a.root, worldLandmarks: lms }, controls: chain[0][2], frameCount: frameNo, deltaTime: 1 / 60 })
      await runNode(chain[1][0], { nodeId: 'look', inputs: { object: a.root }, controls: chain[1][2], frameCount: frameNo, deltaTime: 1 / 60 })
    }
    a.root.updateMatrixWorld(true)
    const head = new THREE.Euler().setFromQuaternion(a.bones.head.getWorldQuaternion(new THREE.Quaternion()), 'YXZ').y
    expect(head).toBeCloseTo(Math.PI / 4, 1) // Look At's 45°, not ten times it
  })
})
