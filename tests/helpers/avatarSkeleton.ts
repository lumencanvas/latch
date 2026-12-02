/**
 * A small humanoid skeleton in @hackbuild/avatar's normalized space (VRM bone names, identity rest
 * rotations, T pose, facing +Z, metres, feet at y = 0), registered as an avatar, for the character
 * nodes' tests. Expressions land in `exprs`.
 */
import * as THREE from 'three'
import { registerAvatar, type AvatarHandle } from '@/services/visual/avatars'
import type { Avatar } from '@hackbuild/avatar/three'

export interface TestAvatar {
  root: THREE.Group
  bones: Record<string, THREE.Bone>
  exprs: Map<string, number>
  handle: AvatarHandle
}

export function makeSkeletonAvatar(): TestAvatar {
  const bones: Record<string, THREE.Bone> = {}
  const bone = (name: string, parent: THREE.Object3D, x: number, y: number) => {
    const b = new THREE.Bone()
    b.name = name
    b.position.set(x, y, 0)
    parent.add(b)
    bones[name] = b
    return b
  }
  const root = new THREE.Group()
  const hips = bone('hips', root, 0, 0.92)
  const spine = bone('spine', hips, 0, 0.1)
  const chest = bone('chest', spine, 0, 0.15)
  const neck = bone('neck', chest, 0, 0.21)
  bone('head', neck, 0, 0.08)
  for (const [side, s] of [['left', 1], ['right', -1]] as const) {
    const upper = bone(`${side}UpperArm`, chest, 0.2 * s, 0.19)
    const lower = bone(`${side}LowerArm`, upper, 0.26 * s, 0)
    const hand = bone(`${side}Hand`, lower, 0.24 * s, 0)
    bone(`${side}MiddleProximal`, hand, 0.08 * s, 0) // the middle finger's base: the hand's direction
    const thigh = bone(`${side}UpperLeg`, hips, 0.1 * s, -0.04)
    const shin = bone(`${side}LowerLeg`, thigh, 0, -0.4)
    const foot = bone(`${side}Foot`, shin, 0, -0.4)
    const toes = bone(`${side}Toes`, foot, 0, -0.05)
    toes.position.z = 0.12
  }
  root.updateMatrixWorld(true)
  const exprs = new Map<string, number>()
  const avatar = {
    root,
    bones,
    expressions: { setValue: (n: string, w: number) => void exprs.set(n, w) },
    update() {},
    dispose() {},
  } as unknown as Avatar
  return { root, bones, exprs, handle: registerAvatar(avatar) }
}
