/**
 * Body → Avatar's solver (parity plan 6.7, the outcome of the pose-solver spike: see
 * docs/agents/plans/POSE_SOLVER_SPIKE_2026-12-02.md). MediaPipe Pose world landmarks onto an
 * avatar's normalized skeleton, where every bone rests at identity aligned with the body:
 * - the hips and chest take their orientation from the hip and shoulder lines, the head from the ears
 *   and nose, each spread over the bones between (spine, chest, upper chest; neck, head);
 * - each limb bone turns the shortest way so its rest direction (toward its child) lies along the
 *   segment between its two landmarks, in its parent's current frame.
 * Landmarks below the visibility threshold leave their bones alone (a seated person's legs).
 */
import * as THREE from 'three'

export interface Landmark {
  x: number
  y: number
  z: number
  visibility?: number
}

/** MediaPipe Pose landmark numbers. */
export const LM = {
  nose: 0, leftEar: 7, rightEar: 8,
  leftShoulder: 11, rightShoulder: 12, leftElbow: 13, rightElbow: 14, leftWrist: 15, rightWrist: 16,
  leftIndex: 19, rightIndex: 20, leftHip: 23, rightHip: 24, leftKnee: 25, rightKnee: 26,
  leftAnkle: 27, rightAnkle: 28, leftFootIndex: 31, rightFootIndex: 32,
} as const

const PAIRS: ReadonlyArray<[number, number]> = [
  [1, 4], [2, 5], [3, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16],
  [17, 18], [19, 20], [21, 22], [23, 24], [25, 26], [27, 28], [29, 30], [31, 32],
]
const MIRROR: number[] = Array.from({ length: 33 }, (_, i) => i)
for (const [a, b] of PAIRS) {
  MIRROR[a] = b
  MIRROR[b] = a
}

/**
 * MediaPipe world landmarks (metres, origin between the hips; x toward the person's left, y down, z
 * away from the camera) in the avatar's space (x its left, y up, z forward, toward the camera).
 * Mirror: the avatar moves like the person's reflection (their right arm moves its left).
 */
export function toAvatarSpace(lms: readonly Landmark[], mirror: boolean): { p: THREE.Vector3[]; v: number[] } {
  const p: THREE.Vector3[] = []
  const v: number[] = []
  for (let i = 0; i < 33; i++) {
    const src = lms[mirror ? MIRROR[i] : i]
    if (!src) {
      p.push(new THREE.Vector3())
      v.push(0)
      continue
    }
    p.push(new THREE.Vector3(mirror ? -src.x : src.x, -src.y, -src.z))
    // A point that isn't finite counts as unseen: it would turn every bone it reaches to NaN.
    const ok = Number.isFinite(src.x) && Number.isFinite(src.y) && Number.isFinite(src.z)
    v.push(!ok ? 0 : typeof src.visibility === 'number' ? src.visibility : 1)
  }
  return { p, v }
}

export interface PoseOptions {
  torso: boolean
  head: boolean
  arms: boolean
  legs: boolean
  /** Landmarks below this visibility (0–1) don't move their bones. */
  minVisibility: number
  /**
   * Lean toward or away from the camera, read from depth. Off: the whole body is first turned about
   * its side axis until the hips-to-shoulders line is upright. MediaPipe's depth tilts an upright
   * person about 40° toward the camera (shoulders read ~30 cm in front of the hips, the head more),
   * which bowed the avatar until the camera saw the top of its head instead of its face.
   */
  lean?: boolean
  /** How far toward the solved pose this frame (1 = all the way; smoothing gives less). */
  amount: number
}

type Bones = Partial<Record<string, THREE.Object3D>>

const tmpA = new THREE.Quaternion()
const tmpB = new THREE.Quaternion()

/** A bone's rotation relative to the avatar's root (world matrices brought up to date on the way). */
function worldRel(o: THREE.Object3D, root: THREE.Object3D, out: THREE.Quaternion): THREE.Quaternion {
  o.getWorldQuaternion(out)
  return out.premultiply(root.getWorldQuaternion(tmpA).invert())
}

/** An orthonormal frame (x left, y up, z forward) from a sideways vector and an up vector. */
function frame(side: THREE.Vector3, up: THREE.Vector3): THREE.Quaternion | null {
  const y = up.clone().normalize()
  const x = side.clone().addScaledVector(y, -side.dot(y))
  if (x.lengthSq() < 1e-10 || y.lengthSq() < 1e-10) return null
  x.normalize()
  const z = new THREE.Vector3().crossVectors(x, y)
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z))
}

/** Turns a chain of bones (each resting at identity) so the last one's frame is `target`, shared equally. */
function setChain(chain: THREE.Object3D[], target: THREE.Quaternion, root: THREE.Object3D, amount: number, touched: Set<THREE.Object3D>): void {
  if (!chain.length || !chain[0].parent) return
  const parentW = worldRel(chain[0].parent, root, tmpB)
  const delta = parentW.clone().invert().multiply(target)
  const share = new THREE.Quaternion().identity().slerp(delta, 1 / chain.length)
  for (const b of chain) {
    b.quaternion.slerp(share, amount)
    touched.add(b)
  }
}

/** Turns `bone` so the direction to `child` (at rest) lies along `dir` (avatar space). */
function aim(bone: THREE.Object3D | undefined, child: THREE.Object3D | undefined, dir: THREE.Vector3, root: THREE.Object3D, amount: number, touched: Set<THREE.Object3D>): void {
  if (!bone || !child || !bone.parent || dir.lengthSq() < 1e-10) return
  const rest = child.position.clone()
  if (rest.lengthSq() < 1e-10) return
  const local = dir.clone().normalize().applyQuaternion(worldRel(bone.parent, root, tmpB).invert())
  const q = new THREE.Quaternion().setFromUnitVectors(rest.normalize(), local)
  bone.quaternion.slerp(q, amount)
  touched.add(bone)
}

const COS_FULL = Math.cos((45 * Math.PI) / 180)
const COS_NONE = Math.cos((75 * Math.PI) / 180)
const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

/**
 * The lean toward (+) or away from the camera, in radians, to take out of an up-pointing body line
 * (z forward). All of it while the line leans up to 45° (MediaPipe's depth reads about 40° for an
 * upright person); fading to none at 75°, and as the line turns sideways (lying on one side, a
 * cartwheel), where y and z are mostly noise. Never a jump: upside down and lying flat get none.
 */
export function leanCorrection(line: THREE.Vector3): number {
  const len = line.length()
  const yz = Math.hypot(line.y, line.z)
  if (len < 1e-6 || yz < 1e-6) return 0
  const upright = clamp01((line.y / yz - COS_NONE) / (COS_FULL - COS_NONE))
  const facing = clamp01((yz / len - 0.5) / 0.3)
  return Math.atan2(line.z, line.y) * upright * facing
}

/** Poses the avatar's normalized bones from MediaPipe world landmarks. Returns the bones it moved. */
export function solvePose(bones: Bones, root: THREE.Object3D, lms: readonly Landmark[], mirror: boolean, o: PoseOptions): Set<THREE.Object3D> {
  const touched = new Set<THREE.Object3D>()
  if (lms.length < 33) return touched
  const { p, v } = toAvatarSpace(lms, mirror)
  const seen = (...ids: number[]) => ids.every((i) => v[i] >= o.minVisibility)
  const mid = (a: number, b: number) => p[a].clone().add(p[b]).multiplyScalar(0.5)
  const amount = Math.min(1, Math.max(0, o.amount))

  const shouldersSeen = seen(LM.leftShoulder, LM.rightShoulder)
  const hipsSeen = seen(LM.leftHip, LM.rightHip)
  if (!o.lean) {
    // Take out the lean depth reads (see PoseOptions.lean): a turn about x only, so a side bend and
    // limbs relative to the body stay as tracked. Measured on the hips-to-shoulders line, or with
    // the hips out of view (at a desk) on the shoulders-to-ears line, which depth tilts the same way.
    const ref = shouldersSeen && hipsSeen
      ? mid(LM.leftShoulder, LM.rightShoulder).sub(mid(LM.leftHip, LM.rightHip))
      : shouldersSeen && seen(LM.leftEar, LM.rightEar)
        ? mid(LM.leftEar, LM.rightEar).sub(mid(LM.leftShoulder, LM.rightShoulder))
        : null
    const angle = ref ? leanCorrection(ref) : 0
    if (angle !== 0) {
      const upright = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -angle)
      for (const q of p) q.applyQuaternion(upright)
    }
  }
  const up = shouldersSeen && hipsSeen ? mid(LM.leftShoulder, LM.rightShoulder).sub(mid(LM.leftHip, LM.rightHip)) : new THREE.Vector3(0, 1, 0)
  const chestFrame = shouldersSeen ? frame(p[LM.leftShoulder].clone().sub(p[LM.rightShoulder]), up) : null

  if (o.torso && chestFrame) {
    const hipsFrame = (hipsSeen ? frame(p[LM.leftHip].clone().sub(p[LM.rightHip]), up) : null) ?? chestFrame
    if (bones.hips) setChain([bones.hips], hipsFrame, root, amount, touched)
    const spine = ['spine', 'chest', 'upperChest'].map((n) => bones[n]).filter((b): b is THREE.Object3D => !!b)
    setChain(spine, chestFrame, root, amount, touched)
  }

  if (o.head && seen(LM.leftEar, LM.rightEar, LM.nose)) {
    const side = p[LM.leftEar].clone().sub(p[LM.rightEar])
    const forward = p[LM.nose].clone().sub(mid(LM.leftEar, LM.rightEar))
    const f = forward.addScaledVector(side.clone().normalize(), -forward.dot(side.clone().normalize()))
    if (f.lengthSq() > 1e-10) {
      const headUp = new THREE.Vector3().crossVectors(f.normalize(), side.clone().normalize())
      const headFrame = frame(side, headUp)
      const chain = ['neck', 'head'].map((n) => bones[n]).filter((b): b is THREE.Object3D => !!b)
      if (headFrame) setChain(chain, headFrame, root, amount, touched)
    }
  }

  const limb = (bone: string, child: string, a: number, b: number) => {
    if (seen(a, b)) aim(bones[bone], bones[child], p[b].clone().sub(p[a]), root, amount, touched)
  }
  for (const side of ['left', 'right'] as const) {
    const L = side === 'left'
    if (o.arms) {
      limb(`${side}UpperArm`, `${side}LowerArm`, L ? LM.leftShoulder : LM.rightShoulder, L ? LM.leftElbow : LM.rightElbow)
      limb(`${side}LowerArm`, `${side}Hand`, L ? LM.leftElbow : LM.rightElbow, L ? LM.leftWrist : LM.rightWrist)
      limb(`${side}Hand`, `${side}MiddleProximal`, L ? LM.leftWrist : LM.rightWrist, L ? LM.leftIndex : LM.rightIndex)
    }
    if (o.legs) {
      limb(`${side}UpperLeg`, `${side}LowerLeg`, L ? LM.leftHip : LM.rightHip, L ? LM.leftKnee : LM.rightKnee)
      limb(`${side}LowerLeg`, `${side}Foot`, L ? LM.leftKnee : LM.rightKnee, L ? LM.leftAnkle : LM.rightAnkle)
      limb(`${side}Foot`, `${side}Toes`, L ? LM.leftAnkle : LM.rightAnkle, L ? LM.leftFootIndex : LM.rightFootIndex)
    }
  }
  return touched
}
