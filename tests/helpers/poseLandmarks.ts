/**
 * Test helpers for Body → Avatar: a varied pose on the test skeleton, and the 33 MediaPipe Pose
 * world landmarks that pose would give (hip-centred, metres, y down, z away from the camera).
 */
import * as THREE from 'three'
import { LM, type Landmark } from '../../src/renderer/registry/characters/avatar-pose/solve'
import type { TestAvatar } from './avatarSkeleton'

type Skel = TestAvatar

/** MediaPipe world landmarks for the skeleton's pose (no mirror), optional noise in metres. */
export function landmarks(a: Skel, noise = 0, rand = mulberry(7)): Landmark[] {
  a.root.updateMatrixWorld(true)
  const w = (n: string) => a.bones[n].getWorldPosition(new THREE.Vector3())
  const headQ = a.bones.head.getWorldQuaternion(new THREE.Quaternion())
  const headAt = (x: number, y: number, z: number) => w('head').add(new THREE.Vector3(x, y, z).applyQuaternion(headQ))
  const pts: THREE.Vector3[] = Array.from({ length: 33 }, () => w('hips'))
  pts[LM.nose] = headAt(0, 0.05, 0.1)
  pts[LM.leftEar] = headAt(0.07, 0.05, 0)
  pts[LM.rightEar] = headAt(-0.07, 0.05, 0)
  const set = (i: number, n: string) => { pts[i] = w(n) }
  set(LM.leftShoulder, 'leftUpperArm'); set(LM.rightShoulder, 'rightUpperArm')
  set(LM.leftElbow, 'leftLowerArm'); set(LM.rightElbow, 'rightLowerArm')
  set(LM.leftWrist, 'leftHand'); set(LM.rightWrist, 'rightHand')
  set(LM.leftIndex, 'leftMiddleProximal'); set(LM.rightIndex, 'rightMiddleProximal')
  set(LM.leftHip, 'leftUpperLeg'); set(LM.rightHip, 'rightUpperLeg')
  set(LM.leftKnee, 'leftLowerLeg'); set(LM.rightKnee, 'rightLowerLeg')
  set(LM.leftAnkle, 'leftFoot'); set(LM.rightAnkle, 'rightFoot')
  set(LM.leftFootIndex, 'leftToes'); set(LM.rightFootIndex, 'rightToes')
  const centre = pts[LM.leftHip].clone().add(pts[LM.rightHip]).multiplyScalar(0.5)
  // Avatar space (x left, y up, z forward) to MediaPipe's (y down, z away from the camera).
  return pts.map((q) => {
    const r = q.clone().sub(centre)
    const n = () => (rand() * 2 - 1) * noise
    return { x: r.x + n(), y: -r.y + n(), z: -r.z + n(), visibility: 0.99 }
  })
}

function mulberry(seed: number) {
  let s = seed
  return () => {
    s |= 0
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A pose: torso twisted and leaning, head turned and tilted, arms everywhere, a knee bent. */
export function pose(a: Skel) {
  const e = (n: string, x: number, y: number, z: number) => a.bones[n].quaternion.setFromEuler(new THREE.Euler(x, y, z, 'YXZ'))
  e('hips', 0.05, 0.3, 0)
  e('spine', 0.1, 0.15, 0.05)
  e('chest', 0.05, 0.1, 0)
  e('neck', 0.1, -0.2, 0)
  e('head', -0.15, -0.3, 0.1)
  e('leftUpperArm', 0.3, -0.4, -1.1)
  e('leftLowerArm', 0, -1.2, 0)
  e('leftHand', 0, 0, 0.4)
  e('rightUpperArm', -0.5, 0.6, 0.9)
  e('rightLowerArm', 0, 0.8, 0)
  e('leftUpperLeg', -0.6, 0, 0.1)
  e('leftLowerLeg', 1.1, 0, 0)
  e('leftFoot', -0.3, 0, 0)
  e('rightUpperLeg', 0.2, 0, -0.1)
}

