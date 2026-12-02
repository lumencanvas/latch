import { describe, it, expect, beforeEach } from 'vitest'
import * as THREE from 'three'
import { load } from '@hackbuild/avatar'
import { loadAvatar } from '@hackbuild/avatar/three'
import { toVrm, vrmBones, vrmExpressionSink } from '@hackbuild/avatar/vrm'
import { buildBoxy } from '../../../../../scripts/avatar-glb.mjs'
import { unifyRig } from './node'
import face from '../avatar-face/node'
import { registerAvatar, unregisterAvatar, type AvatarHandle } from '@/services/visual/avatars'
import { collectedLifecycles } from '@/engine/nodeState'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

/**
 * A rig that isn't VRM (Boxy as a Mixamo-style GLB: bones along their limbs, a roll on the spine
 * chain, centimetres), through the real libraries. Its raw bones aren't aligned with the body, so
 * the character nodes need the normalized skeleton `toVrm` adds.
 */
const lib = { toVrm, vrmBones, vrmExpressionSink }
let handles: AvatarHandle[] = []
beforeEach(async () => {
  resetNodeState()
  for (const h of handles) unregisterAvatar(h)
  handles = []
  await load()
})

describe('a Mixamo-style rig', () => {
  it('loads with raw bones that are not aligned with the body', async () => {
    const raw = await loadAvatar(buildBoxy({ variant: 'mixamo' }), { name: 'boxy.glb' })
    expect(raw.format).toBe('glb')
    expect(raw.vrm).toBeNull()
    expect(raw.bones.spine!.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(1) // the spine roll
    raw.root.updateMatrixWorld(true)
    const head = raw.bones.head!.getWorldPosition(new THREE.Vector3())
    expect(head.y).toBeGreaterThan(1.3) // centimetres came out as metres
    expect(head.y).toBeLessThan(1.7)
    // The skin binds rigidly at rest: each bone's world matrix undoes its inverse bind (a bad one
    // collapses or blows up the mesh on the GPU while the bones look fine).
    raw.root.traverse((o) => {
      const m = o as THREE.SkinnedMesh
      if (!m.isSkinnedMesh) return
      m.skeleton.bones.forEach((b, i) => {
        expect(b.matrixWorld.clone().multiply(m.skeleton.boneInverses[i]).multiply(m.bindMatrix).determinant()).toBeCloseTo(1, 3)
      })
    })
  })

  it('gets a normalized skeleton, so Face → Avatar nods the real head down, not sideways', async () => {
    const raw = await loadAvatar(buildBoxy({ variant: 'mixamo' }), { name: 'boxy.glb' })
    const avatar = unifyRig(raw, lib)
    expect(avatar.root).not.toBe(raw.root) // the group holding the model and its normalized skeleton
    expect(avatar.bones.head!.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0, 6)
    const handle = registerAvatar(avatar)
    handles.push(handle)
    avatar.root.updateMatrixWorld(true)
    const before = raw.bones.head!.getWorldQuaternion(new THREE.Quaternion())
    for (let i = 0; i < 10; i++) {
      for (const l of collectedLifecycles()) l.beginFrame?.()
      await runNode(face, { nodeId: 'face', inputs: { object: avatar.root, blendshapes: { jawOpen: 0 }, headRotation: { pitch: -25, yaw: 0, roll: 0 } }, controls: { smoothing: 0, mirror: false } })
      avatar.update(1 / 60)
    }
    avatar.root.updateMatrixWorld(true)
    // What the real head turned by, in the world: 25° about the body's sideways axis (a nod).
    const delta = raw.bones.head!.getWorldQuaternion(new THREE.Quaternion()).multiply(before.clone().invert())
    expect(2 * Math.acos(Math.min(1, Math.abs(delta.w)))).toBeCloseTo((25 * Math.PI) / 180, 2)
    expect(Math.abs(new THREE.Vector3(delta.x, delta.y, delta.z).normalize().x)).toBeGreaterThan(0.98)

    // Its expressions come from its morph names (Smile, Blink_L…), through the same sink.
    avatar.expressions.setValue('happy', 1)
    avatar.update(1 / 60)
    const morph = (mesh: string, target: string) => {
      let v = -1
      avatar.root.traverse((o) => {
        const m = o as unknown as { name: string; morphTargetInfluences?: number[]; morphTargetDictionary?: Record<string, number> }
        if (m.name === mesh && m.morphTargetInfluences && m.morphTargetDictionary?.[target] !== undefined) v = m.morphTargetInfluences[m.morphTargetDictionary[target]]
      })
      return v
    }
    expect(morph('Mouth', 'Smile')).toBeGreaterThan(0.5)
    // (a full smile blends blinks away, as toVrm sets it: these rigs' smiles often close the eyes)
    avatar.expressions.setValue('happy', 0)
    avatar.expressions.setValue('blinkLeft', 1)
    avatar.update(1 / 60)
    expect(morph('Eyes', 'Blink_L')).toBeGreaterThan(0.5)
    expect(morph('Eyes', 'Blink_R')).toBeLessThan(0.01)
    avatar.dispose()
  })
})
