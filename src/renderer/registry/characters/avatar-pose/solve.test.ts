import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { LM, leanCorrection, solvePose, toAvatarSpace, type Landmark } from '@latch/engine-ts/nodes/characters/avatar-pose/solve'
import { landmarks, pose } from '../../../../../tests/helpers/poseLandmarks'
import { makeSkeletonAvatar } from '../../../../../tests/helpers/avatarSkeleton'
import { unregisterAvatar } from '@/services/visual/avatars'

/**
 * Round trip (the pose-solver spike's measure): pose the skeleton, write the landmarks MediaPipe
 * would report for it, reset, solve, and compare each bone's direction and the torso and head frames.
 */
type Skel = ReturnType<typeof makeSkeletonAvatar>
const deg = (r: number) => (r * 180) / Math.PI

function skeleton(): Skel {
  const a = makeSkeletonAvatar()
  unregisterAvatar(a.handle)
  return a
}

const LIMBS: Array<[string, string]> = [
  ['leftUpperArm', 'leftLowerArm'], ['leftLowerArm', 'leftHand'], ['leftHand', 'leftMiddleProximal'],
  ['rightUpperArm', 'rightLowerArm'], ['rightLowerArm', 'rightHand'], ['rightHand', 'rightMiddleProximal'],
  ['leftUpperLeg', 'leftLowerLeg'], ['leftLowerLeg', 'leftFoot'], ['leftFoot', 'leftToes'],
  ['rightUpperLeg', 'rightLowerLeg'], ['rightLowerLeg', 'rightFoot'], ['rightFoot', 'rightToes'],
]

/** Each limb's world direction, the hips/chest/head world frames. */
function snapshot(a: Skel) {
  a.root.updateMatrixWorld(true)
  const w = (n: string) => a.bones[n].getWorldPosition(new THREE.Vector3())
  const q = (n: string) => a.bones[n].getWorldQuaternion(new THREE.Quaternion())
  return {
    dirs: LIMBS.map(([b, c]) => w(c).sub(w(b)).normalize()),
    frames: ['hips', 'chest', 'head'].map(q),
  }
}

function errors(x: ReturnType<typeof snapshot>, y: ReturnType<typeof snapshot>) {
  return {
    limbs: x.dirs.map((d, i) => deg(d.angleTo(y.dirs[i]))),
    frames: x.frames.map((f, i) => deg(f.angleTo(y.frames[i]))),
  }
}

// Lean on: these round trips check that a real lean is recovered.
const OPTS = { torso: true, head: true, arms: true, legs: true, minVisibility: 0.5, amount: 1, lean: true }

describe('pose solver (spike measure)', () => {
  it('maps MediaPipe axes to the avatar, and Mirror swaps the sides', () => {
    const lms: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0 }))
    lms[LM.leftWrist] = { x: 0.5, y: -0.4, z: -0.2 } // to its left, above the hips, toward the camera
    const { p } = toAvatarSpace(lms, false)
    expect(p[LM.leftWrist].toArray()).toEqual([0.5, 0.4, 0.2])
    const mirrored = toAvatarSpace(lms, true)
    expect(mirrored.p[LM.rightWrist].toArray()).toEqual([-0.5, 0.4, 0.2]) // the person's left drives its right
  })

  it('recovers a pose from its own landmarks: limbs and head exactly, the torso within its ambiguity', () => {
    const a = skeleton()
    pose(a)
    const truth = snapshot(a)
    const lms = landmarks(a)
    for (const b of Object.values(a.bones)) b.quaternion.identity()
    solvePose(a.bones, a.root, lms, false, OPTS)
    const err = errors(truth, snapshot(a))
    for (const x of err.limbs) expect(x).toBeLessThan(0.01)
    expect(err.frames[2]).toBeLessThan(0.01) // the head, from the ears and nose
    // Hips and shoulders give the torso's chord, not how a lean splits between pelvis and spine:
    // the measured 5.5° (hips) and 3.5° (chest) on this pose are that ambiguity, not drift.
    expect(err.frames[0]).toBeLessThan(8)
    expect(err.frames[1]).toBeLessThan(8)
  })

  it('holds up with 1 cm of landmark noise (a few degrees)', () => {
    const a = skeleton()
    pose(a)
    const truth = snapshot(a)
    const lms = landmarks(a, 0.01)
    for (const b of Object.values(a.bones)) b.quaternion.identity()
    solvePose(a.bones, a.root, lms, false, OPTS)
    const err = errors(truth, snapshot(a))
    const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length
    expect(mean(err.limbs)).toBeLessThan(6)
    expect(Math.max(...err.frames)).toBeLessThan(12)
  })

  it('treats a landmark that is not a finite number as unseen, so no bone turns NaN', () => {
    const a = skeleton()
    pose(a)
    const lms = landmarks(a)
    lms[LM.leftElbow] = { ...lms[LM.leftElbow], x: NaN }
    lms[LM.nose] = { ...lms[LM.nose], z: Infinity }
    for (const b of Object.values(a.bones)) b.quaternion.identity()
    solvePose(a.bones, a.root, lms, false, OPTS)
    for (const [n, b] of Object.entries(a.bones)) {
      expect([b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w].every(Number.isFinite), n).toBe(true)
    }
  })

  it('leaves alone what it cannot see (a seated person: legs out of frame)', () => {
    const a = skeleton()
    pose(a)
    const lms = landmarks(a)
    for (const i of [LM.leftHip, LM.rightHip, LM.leftKnee, LM.rightKnee, LM.leftAnkle, LM.rightAnkle, LM.leftFootIndex, LM.rightFootIndex]) lms[i].visibility = 0.1
    for (const b of Object.values(a.bones)) b.quaternion.identity()
    const touched = solvePose(a.bones, a.root, lms, false, OPTS)
    for (const n of ['leftUpperLeg', 'leftLowerLeg', 'rightUpperLeg']) {
      expect(touched.has(a.bones[n])).toBe(false)
      expect(a.bones[n].quaternion.angleTo(new THREE.Quaternion())).toBe(0)
    }
    expect(touched.has(a.bones.leftUpperArm)).toBe(true)
  })

  it('moves part of the way when smoothing (amount < 1)', () => {
    const a = skeleton()
    pose(a)
    const target = a.bones.leftUpperArm.quaternion.clone()
    const lms = landmarks(a)
    for (const b of Object.values(a.bones)) b.quaternion.identity()
    solvePose(a.bones, a.root, lms, false, { ...OPTS, torso: false, head: false, amount: 0.5 })
    const moved = a.bones.leftUpperArm.quaternion.angleTo(new THREE.Quaternion())
    expect(moved).toBeGreaterThan(0.1)
    expect(moved).toBeLessThan(target.angleTo(new THREE.Quaternion()) * 0.75)
  })

  it('keeps an upright person upright when depth reads them as leaning (Lean off)', () => {
    // Real MediaPipe on an upright figure: z grows toward the camera with height, about 40° of tilt
    // (measured on LATCH's own render: shoulders z −0.33 at y −0.39, nose −0.53 at −0.51).
    const a = skeleton()
    a.root.updateMatrixWorld(true)
    const upright = snapshot(a)
    const th = (40 * Math.PI) / 180
    const tilted = landmarks(a).map((l) => ({ ...l, y: l.y * Math.cos(th) - l.z * Math.sin(th), z: l.y * Math.sin(th) + l.z * Math.cos(th) }))

    solvePose(a.bones, a.root, tilted, false, { ...OPTS, lean: false })
    const off = errors(upright, snapshot(a))
    for (const x of off.frames) expect(x).toBeLessThan(1) // hips, chest and head stay upright, face forward
    for (const x of off.limbs) expect(x).toBeLessThan(1)

    for (const b of Object.values(a.bones)) b.quaternion.identity()
    solvePose(a.bones, a.root, tilted, false, OPTS)
    expect(errors(upright, snapshot(a)).frames[2]).toBeGreaterThan(30) // Lean on: the bow that blacked out faces
  })

  it('keeps the head up at a desk too (hips out of view, Lean off)', () => {
    const a = skeleton()
    a.root.updateMatrixWorld(true)
    const upright = snapshot(a)
    const th = (40 * Math.PI) / 180
    const tilted = landmarks(a).map((l) => ({ ...l, y: l.y * Math.cos(th) - l.z * Math.sin(th), z: l.y * Math.sin(th) + l.z * Math.cos(th) }))
    for (const i of [LM.leftHip, LM.rightHip, LM.leftKnee, LM.rightKnee, LM.leftAnkle, LM.rightAnkle, LM.leftFootIndex, LM.rightFootIndex]) tilted[i].visibility = 0.1
    solvePose(a.bones, a.root, tilted, false, { ...OPTS, lean: false })
    const err = errors(upright, snapshot(a))
    expect(err.frames[1]).toBeLessThan(1) // chest
    expect(err.frames[2]).toBeLessThan(2) // head: was 40° off
  })

  it('takes no lean out of a body lying on its side, so noise can not swing it', () => {
    for (const noise of [0.01, -0.01, 0.02]) {
      const a = skeleton()
      a.bones.hips.quaternion.setFromEuler(new THREE.Euler(0, 0, Math.PI / 2))
      const lms = landmarks(a)
      lms[LM.leftShoulder].y -= noise; lms[LM.rightShoulder].y -= noise
      lms[LM.leftShoulder].z -= 0.03; lms[LM.rightShoulder].z -= 0.03
      for (const b of Object.values(a.bones)) b.quaternion.identity()
      solvePose(a.bones, a.root, lms, false, { ...OPTS, lean: false })
      const off = snapshot(a)
      for (const b of Object.values(a.bones)) b.quaternion.identity()
      solvePose(a.bones, a.root, lms, false, OPTS)
      const on = snapshot(a)
      for (let i = 0; i < 3; i++) expect(deg(off.frames[i].angleTo(on.frames[i]))).toBeLessThan(3) // was up to 72°
    }
  })

  it('leanCorrection: all of an upright lean, none lying flat or upside down', () => {
    const v = (y: number, z: number, x = 0) => new THREE.Vector3(x, y, z)
    expect(deg(leanCorrection(v(Math.cos(0.7), Math.sin(0.7))))).toBeCloseTo(deg(0.7), 5) // 40°: all
    expect(leanCorrection(v(0.01, 1))).toBe(0) // lying toward the camera
    expect(leanCorrection(v(-1, 0.2))).toBe(0) // upside down
    expect(leanCorrection(v(0.05, 0.05, 1))).toBe(0) // on its side
  })
})

