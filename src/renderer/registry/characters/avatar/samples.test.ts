import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as THREE from 'three'
import { load } from '@hackbuild/avatar'
import { loadAvatar } from '@hackbuild/avatar/three'
import { toVrm, vrmBones, vrmExpressionSink } from '@hackbuild/avatar/vrm'
import { unifyRig } from './load'
import { untextured } from '../../../../../tests/helpers/glb'

/**
 * The sample bodies (S1) load as avatars through the real libraries and get the normalized skeleton
 * every character node works in: +Z forward, left at +X, about human height, on the floor.
 */
const lib = { toVrm, vrmBones, vrmExpressionSink }
const sample = (f: string) => new Uint8Array(readFileSync(join(__dirname, '../../../../../public/samples', f)))

beforeAll(async () => {
  await load()
})

describe.each([
  ['robot.glb', 'the pink and black robot (ARBOR\'s body, Quaternius CC0)'],
  ['moheeb.glb', 'the maintainer\'s likeness'],
])('%s, %s', (file) => {
  it('loads as an avatar facing +Z with its left at +X, standing on the floor', async () => {
    const raw = await loadAvatar(untextured(sample(file)), { name: file })
    const avatar = unifyRig(raw, lib)
    for (const b of ['hips', 'spine', 'head', 'leftUpperArm', 'rightUpperArm', 'leftUpperLeg', 'rightLowerLeg'] as const) {
      expect(avatar.bones[b], b).toBeTruthy()
    }
    avatar.root.updateMatrixWorld(true)
    const at = (b: 'head' | 'leftUpperArm' | 'rightUpperArm' | 'leftFoot') => avatar.root.worldToLocal(avatar.bones[b]!.getWorldPosition(new THREE.Vector3()))
    expect(at('leftUpperArm').x).toBeGreaterThan(at('rightUpperArm').x)
    const head = at('head').y
    expect(head).toBeGreaterThan(1.2)
    expect(head).toBeLessThan(2.1)
    expect(Math.abs(at('leftFoot').y)).toBeLessThan(0.25)
    // The normalized bones rest at identity, so the nodes' rotations mean the same on every body.
    expect(avatar.bones.leftUpperArm!.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0, 5)
    avatar.dispose()
  })
})

describe('robot.glb', () => {
  it('carries its clips for Motion and Clip Player, and its two colours', async () => {
    const raw = await loadAvatar(sample('robot.glb'), { name: 'robot.glb' })
    expect(raw.animations.map((c) => c.name)).toEqual(expect.arrayContaining(['Idle', 'Walk', 'Dance']))
    let colours = 0
    raw.root.traverse((o) => {
      const m = o as THREE.Mesh
      if (m.isMesh && m.geometry.getAttribute('color')) colours = m.geometry.getAttribute('color').count
    })
    expect(colours).toBeGreaterThan(7000)
  })
})
