import { describe, it, expect, beforeEach } from 'vitest'
import * as THREE from 'three'
import { ARKIT_COMPOSITES } from '@hackbuild/rig/expressions'
import spec from '@latch/engine-ts/nodes/characters/avatar-face'
import { FACE_PRESETS, FaceSolver, ease, mirrorShapes } from './logic'
import { unregisterAvatar, type AvatarHandle } from '@/services/visual/avatars'
import { collectedLifecycles } from '@/engine/nodeState'
import { makeSkeletonAvatar } from '../../../../../tests/helpers/avatarSkeleton'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

const solve = (scores: Record<string, number>) => {
  const s = new FaceSolver(FACE_PRESETS, ARKIT_COMPOSITES)
  const w = s.solve(scores, 200)
  return Object.fromEntries(FACE_PRESETS.map((p, i) => [p, w[i]])) as Record<string, number>
}

describe('face logic', () => {
  it('reads the preset a face is closest to, not every preset that shares a shape', () => {
    // A real smile squints the cheeks and eyes too: all of happy. Lips alone are most of it.
    const smile = solve({ mouthSmileLeft: 0.9, mouthSmileRight: 0.9, cheekSquintLeft: 0.4, cheekSquintRight: 0.4, eyeSquintLeft: 0.3, eyeSquintRight: 0.3 })
    expect(smile.happy).toBeGreaterThan(0.95)
    expect(solve({ mouthSmileLeft: 1, mouthSmileRight: 1 }).happy).toBeGreaterThan(0.8)
    expect(smile.relaxed).toBeUndefined() // a mood, not tracked
    expect(smile.ih).toBeLessThan(0.3)
    const jaw = solve({ jawOpen: 0.7 })
    expect(jaw.aa).toBeGreaterThan(0.7)
    for (const v of ['ih', 'ou', 'ee', 'oh']) expect(jaw[v]).toBeLessThan(0.3)
    expect(solve({ mouthPucker: 0.85, jawOpen: 0.15 }).ou).toBeGreaterThan(0.9)
    const wink = solve({ eyeBlinkLeft: 1 })
    expect([wink.blinkLeft, wink.blinkRight]).toEqual([expect.closeTo(1, 2), expect.closeTo(0, 2)])
    expect(solve({ browInnerUp: 0.8, mouthFrownLeft: 0.7, mouthFrownRight: 0.7 }).sad).toBeGreaterThan(0.8)
    expect(Math.max(...Object.values(solve({})))).toBe(0)
  })

  it('mirrors left and right, and eases', () => {
    expect(mirrorShapes({ eyeBlinkLeft: 1, mouthSmileRight: 0.5, jawOpen: 0.2 })).toEqual({ eyeBlinkRight: 1, mouthSmileLeft: 0.5, jawOpen: 0.2 })
    expect(ease(0, 1, 0, 1 / 60)).toBe(1)
    expect(ease(0, 1, 0.5, 1 / 60)).toBeCloseTo(0.5)
    expect(ease(0, 1, 0.5, 2 / 60)).toBeCloseTo(0.75) // a long frame catches up further
  })
})

let handles: AvatarHandle[] = []
beforeEach(() => {
  resetNodeState()
  for (const h of handles) unregisterAvatar(h)
  handles = []
})

async function frames(n: number, inputs: Record<string, unknown>, controls: Record<string, unknown> = {}, id = 'face') {
  let last = new Map<string, unknown>()
  for (let i = 0; i < n; i++) {
    for (const l of collectedLifecycles()) l.beginFrame?.()
    ;[last] = await runFrames(spec, [{ inputs, controls }], id)
  }
  return last
}

const yaw = (o: THREE.Object3D) => new THREE.Euler().setFromQuaternion(o.quaternion, 'YXZ').y
const pitch = (o: THREE.Object3D) => new THREE.Euler().setFromQuaternion(o.quaternion, 'YXZ').x

describe('avatar-face (Face → Avatar)', () => {
  it('turns a smile and a wink into the avatar\'s expressions, mirrored by default', async () => {
    const a = makeSkeletonAvatar()
    handles.push(a.handle)
    const face = { blendshapes: { mouthSmileLeft: 1, mouthSmileRight: 1, eyeBlinkLeft: 1 }, headRotation: { pitch: 0, yaw: 0, roll: 0 } }
    let out = await frames(10, { object: a.root, ...face }, { smoothing: 0, mirror: false })
    expect(out.get('detected')).toBe(true)
    expect(out.get('object')).toBe(a.root)
    expect(a.exprs.get('happy')).toBeGreaterThan(0.8)
    expect(a.exprs.get('blinkLeft')).toBeGreaterThan(0.9)
    expect(a.exprs.get('blinkRight')).toBeLessThan(0.1)
    out = await frames(10, { object: a.root, ...face }, { smoothing: 0 }) // Mirror on
    expect(out.get('detected')).toBe(true)
    expect([a.exprs.get('blinkLeft'), a.exprs.get('blinkRight')]).toEqual([expect.closeTo(0, 1), expect.closeTo(1, 1)])
  })

  it('Perfect Sync passes the ARKit shapes through by name', async () => {
    const a = makeSkeletonAvatar()
    handles.push(a.handle)
    await frames(3, { object: a.root, blendshapes: { cheekPuff: 0.6, tongueOut: 0.4 }, headRotation: null }, { smoothing: 0, perfectSync: true, mirror: false })
    expect(a.exprs.get('cheekPuff')).toBeCloseTo(0.6)
    expect(a.exprs.get('tongueOut')).toBeCloseTo(0.4)
    expect(a.exprs.get('happy')).toBe(0) // the presets are held at 0: the ARKit shapes are the face
    // Lost, or Expressions switched off: what it drove eases back to 0.
    await frames(3, { object: a.root, blendshapes: {}, headRotation: null }, { smoothing: 0, perfectSync: true, mirror: false })
    expect(a.exprs.get('cheekPuff')).toBe(0)
    await frames(3, { object: a.root, blendshapes: { mouthSmileLeft: 1, mouthSmileRight: 1 }, headRotation: null }, { smoothing: 0 })
    expect(a.exprs.get('happy')).toBeGreaterThan(0.5)
    await frames(3, { object: a.root, blendshapes: { mouthSmileLeft: 1, mouthSmileRight: 1 }, headRotation: null }, { smoothing: 0, face: false })
    expect(a.exprs.get('happy')).toBe(0)
  })

  it('turns the head with yours over neck and head, mirrored, without piling up', async () => {
    const a = makeSkeletonAvatar()
    handles.push(a.handle)
    const rot = { headRotation: { pitch: 10, yaw: 30, roll: 0 }, blendshapes: { jawOpen: 0 } }
    for (let k = 0; k < 3; k++) {
      await frames(20, { object: a.root, ...rot }, { smoothing: 0, mirror: false })
      expect(yaw(a.bones.neck) + yaw(a.bones.head)).toBeCloseTo(30 * Math.PI / 180, 2)
      expect(pitch(a.bones.neck) + pitch(a.bones.head)).toBeCloseTo(10 * Math.PI / 180, 2)
    }
    await frames(20, { object: a.root, ...rot }, { smoothing: 0 })
    expect(yaw(a.bones.neck) + yaw(a.bones.head)).toBeCloseTo(-30 * Math.PI / 180, 2)
    await frames(20, { object: a.root, ...rot }, { smoothing: 0, flipPitch: true })
    expect(pitch(a.bones.neck) + pitch(a.bones.head)).toBeCloseTo(-10 * Math.PI / 180, 2)
  })

  it("keeps the head when a head rotation isn't a number (NaN, as Face Mesh sent until 1.10.2), and still turns after", async () => {
    const a = makeSkeletonAvatar()
    handles.push(a.handle)
    const finite = (o: THREE.Object3D) => [o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w].every(Number.isFinite)
    for (const head of [true, false]) {
      await frames(10, { object: a.root, blendshapes: { jawOpen: 0 }, headRotation: { pitch: NaN, yaw: NaN, roll: NaN } }, { head })
      expect(finite(a.bones.neck) && finite(a.bones.head)).toBe(true)
    }
    await frames(20, { object: a.root, blendshapes: { jawOpen: 0 }, headRotation: { pitch: 0, yaw: 30, roll: 0 } }, { smoothing: 0, mirror: false })
    expect(yaw(a.bones.neck) + yaw(a.bones.head)).toBeCloseTo(30 * Math.PI / 180, 2)
  })

  it('owns the face while tracking (an Alive\'s resting face can\'t leak in), and lets go once the face is lost', async () => {
    const a = makeSkeletonAvatar()
    handles.push(a.handle)
    const alive = () => { a.exprs.set('relaxed', 0.3); a.exprs.set('blink', 0.8) } // an Alive before it, every frame
    const tracked = { object: a.root, blendshapes: { jawOpen: 0.2 }, headRotation: { pitch: 0, yaw: 0, roll: 0 } }
    for (let i = 0; i < 5; i++) { alive(); await frames(1, tracked, { smoothing: 0 }) }
    expect([a.exprs.get('relaxed'), a.exprs.get('blink')]).toEqual([0, 0])
    const lost = { object: a.root, blendshapes: {}, headRotation: null }
    for (let i = 0; i < 5; i++) { alive(); await frames(1, lost, { smoothing: 0 }) }
    // Released: what comes before it shows again.
    expect([a.exprs.get('relaxed'), a.exprs.get('blink')]).toEqual([0.3, 0.8])
    a.exprs.set('aa', 0.5)
    await frames(1, lost, { smoothing: 0 })
    expect(a.exprs.get('aa')).toBe(0.5)
  })

  it('eases back to rest when the face is lost, and lets go when removed', async () => {
    const a = makeSkeletonAvatar()
    handles.push(a.handle)
    await frames(30, { object: a.root, blendshapes: { mouthSmileLeft: 1, mouthSmileRight: 1 }, headRotation: { pitch: 0, yaw: 20, roll: 0 } })
    expect(a.exprs.get('happy')).toBeGreaterThan(0.8)
    const lost = await frames(60, { object: a.root, blendshapes: {}, headRotation: null })
    expect(lost.get('detected')).toBe(false)
    expect(a.exprs.get('happy')).toBeLessThan(0.01)
    expect(Math.abs(yaw(a.bones.head))).toBeLessThan(0.01)

    await frames(30, { object: a.root, blendshapes: { mouthSmileLeft: 1, mouthSmileRight: 1 }, headRotation: { pitch: 0, yaw: 20, roll: 0 } })
    resetNodeState()
    expect(a.exprs.get('happy')).toBe(0)
    expect(a.bones.head.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0, 6)
    const bad = await frames(1, { object: new THREE.Group() }, {}, 'face-2')
    expect(String(bad.get('_error'))).toMatch(/Avatar/)
  })

  it('unwiring the avatar lets go of the face at once', async () => {
    const a = makeSkeletonAvatar()
    handles.push(a.handle)
    await frames(5, { object: a.root, blendshapes: { eyeBlinkLeft: 1 }, headRotation: { pitch: 0, yaw: 20, roll: 0 } }, { smoothing: 0, mirror: false })
    expect(a.exprs.get('blinkLeft')).toBeGreaterThan(0.5)
    await frames(1, { blendshapes: { eyeBlinkLeft: 1 } }, { smoothing: 0 })
    expect(a.exprs.get('blinkLeft')).toBe(0)
    expect(a.bones.head.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0, 6)
  })
})
