import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as THREE from 'three'
import { load } from '@hackbuild/avatar'
import { loadAvatar } from '@hackbuild/avatar/three'
import { toVrm, vrmBones, vrmExpressionSink } from '@hackbuild/avatar/vrm'
import { unifyRig } from './node'

/**
 * The sample bodies (S1) load as avatars through the real libraries and get the normalized skeleton
 * every character node works in: +Z forward, left at +X, about human height, on the floor.
 */
const lib = { toVrm, vrmBones, vrmExpressionSink }
const sample = (f: string) => new Uint8Array(readFileSync(join(__dirname, '../../../../../public/samples', f)))

/**
 * The GLB without its textures: happy-dom never finishes decoding an image, so a textured model's
 * load would hang here (the skeleton and mesh are what's checked).
 */
function untextured(glb: Uint8Array): Uint8Array {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength)
  const jsonLen = view.getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen)))
  delete json.images
  delete json.textures
  delete json.samplers
  for (const m of json.materials ?? []) {
    for (const k of ['normalTexture', 'occlusionTexture', 'emissiveTexture']) delete m[k]
    if (m.pbrMetallicRoughness) {
      delete m.pbrMetallicRoughness.baseColorTexture
      delete m.pbrMetallicRoughness.metallicRoughnessTexture
    }
  }
  let text = JSON.stringify(json)
  while (text.length % 4) text += ' '
  const j = new TextEncoder().encode(text)
  const rest = glb.subarray(20 + jsonLen)
  const out = new Uint8Array(12 + 8 + j.length + rest.length)
  const o = new DataView(out.buffer)
  out.set(glb.subarray(0, 12))
  o.setUint32(8, out.length, true)
  o.setUint32(12, j.length, true)
  o.setUint32(16, 0x4e4f534a, true) // JSON
  out.set(j, 20)
  out.set(rest, 20 + j.length)
  return out
}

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
