import { mirrorShapes } from '../avatar-face/logic'

/**
 * What the Live2D node's inputs mean to a Cubism model: Face Mesh's head turn and blendshapes as
 * the standard parameters every model made from Live2D's template has (ParamAngleX, ParamEyeLOpen,
 * ParamMouthOpenY…), and expression and motion names as the model's own.
 */

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

export interface HeadRotation {
  yaw?: unknown
  pitch?: unknown
  roll?: unknown
}

/**
 * The head and face as parameter values. Face Mesh gives degrees in the camera's frame (yaw toward
 * the image's right, pitch down, roll counterclockwise); a Cubism model turns toward the viewer's
 * right on +AngleX, looks up on +AngleY and tilts clockwise on +AngleZ (seen on Live2D's Hiyori,
 * 2026-12-05). Mirror makes it move like your reflection. Eyes, brows and mouth come from the
 * ARKit blendshapes; Live2D's L and R are the character's own (EyeLOpen closes the eye on the
 * viewer's right), as ARKit's are.
 */
export function faceParams(
  shapes: Readonly<Record<string, number>> | null,
  rot: HeadRotation | null,
  mirror: boolean
): Record<string, number> {
  const out: Record<string, number> = {}
  if (rot) {
    const s = mirror ? -1 : 1
    const x = clamp(s * num(rot.yaw), -30, 30)
    out.ParamAngleX = x
    out.ParamAngleY = clamp(-num(rot.pitch), -30, 30)
    out.ParamAngleZ = clamp(-s * num(rot.roll), -30, 30)
    out.ParamBodyAngleX = clamp(x / 3, -10, 10)
  }
  if (shapes) {
    const f = mirror ? mirrorShapes(shapes) : shapes
    const g = (name: string) => clamp(num(f[name]), 0, 1)
    out.ParamEyeLOpen = clamp(1 - g('eyeBlinkLeft') * 1.2, 0, 1)
    out.ParamEyeROpen = clamp(1 - g('eyeBlinkRight') * 1.2, 0, 1)
    out.ParamEyeLSmile = g('eyeSquintLeft')
    out.ParamEyeRSmile = g('eyeSquintRight')
    out.ParamBrowLY = clamp(
      (g('browInnerUp') + g('browOuterUpLeft')) / 2 - g('browDownLeft'),
      -1,
      1
    )
    out.ParamBrowRY = clamp(
      (g('browInnerUp') + g('browOuterUpRight')) / 2 - g('browDownRight'),
      -1,
      1
    )
    out.ParamMouthOpenY = clamp(g('jawOpen') * 1.3, 0, 1)
    const smile = (g('mouthSmileLeft') + g('mouthSmileRight')) / 2
    const frown = (g('mouthFrownLeft') + g('mouthFrownRight')) / 2
    out.ParamMouthForm = clamp((smile - frown) * 1.5, -1, 1)
    out.ParamCheek = clamp((g('cheekSquintLeft') + g('cheekSquintRight')) / 2, 0, 1)
  }
  return out
}

/** Whether the eyes are tracked (then the model's own blinking stays off). */
export function eyesTracked(shapes: Readonly<Record<string, number>> | null): boolean {
  return !!shapes && ('eyeBlinkLeft' in shapes || 'eyeBlinkRight' in shapes)
}

export const MAX_PARAMS = 256

/** The Params input: an object of parameter ids and values ({ ParamCheek: 1 }). */
export function paramValues(v: unknown): Array<[string, number]> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return []
  const out: Array<[string, number]> = []
  for (const [id, value] of Object.entries(v as Record<string, unknown>)) {
    if (typeof value !== 'number' || !Number.isFinite(value) || !id) continue
    out.push([id, value])
    if (out.length >= MAX_PARAMS) break
  }
  return out
}

/** A name from `names` for what was asked: the same (ignoring case), else the only one starting so. */
export function matchName(names: readonly string[], want: string): string | null {
  const w = want.trim().toLowerCase()
  if (!w) return null
  const exact = names.find((n) => n.toLowerCase() === w)
  if (exact) return exact
  const starts = names.filter((n) => n.toLowerCase().startsWith(w))
  return starts.length === 1 ? starts[0] : null
}

export interface MotionGroup {
  name: string
  count: number
}

/** Each motion by name: its group's name, numbered from 1 when the group has more than one. */
export function motionNames(groups: readonly MotionGroup[]): string[] {
  return groups.flatMap((g) =>
    g.count === 1 ? [g.name] : Array.from({ length: g.count }, (_, i) => `${g.name} ${i + 1}`)
  )
}

/**
 * The motion a name asks for: "TapBody 2" is that one; a group's name alone ("TapBody", "idle") is
 * any of its motions (index null).
 */
export function findMotion(
  groups: readonly MotionGroup[],
  want: string
): { group: string; index: number | null } | null {
  const w = want.trim()
  if (!w) return null
  const numbered = /^(.*?)\s+(\d+)$/.exec(w)
  if (numbered) {
    const g = groups.find((x) => x.name.toLowerCase() === numbered[1].toLowerCase())
    const i = Number(numbered[2]) - 1
    if (g && i >= 0 && i < g.count) return { group: g.name, index: i }
  }
  const name = matchName(
    groups.map((g) => g.name),
    w
  )
  return name ? { group: name, index: null } : null
}

/**
 * Which of a group's motions to play: the one asked for if it loaded, else any that loaded (a
 * motion whose file was missing is never picked). Null when there's nothing to play.
 */
export function pickMotion(
  loaded: readonly boolean[],
  index: number | null,
  random: () => number = Math.random
): number | null {
  if (index !== null) return loaded[index] ? index : null
  const ok = loaded.flatMap((l, i) => (l ? [i] : []))
  return ok.length ? ok[Math.floor(random() * ok.length)] : null
}

/** The idle group, by Live2D's convention named "Idle" (any case). */
export function idleGroup(groups: readonly MotionGroup[]): string | null {
  return groups.find((g) => g.name.toLowerCase() === 'idle' && g.count > 0)?.name ?? null
}

/** A Pose landmark: x and y 0–1 across the image (y down), visibility 0–1. */
export interface PoseLandmark {
  x?: unknown
  y?: unknown
  visibility?: unknown
}

/**
 * One arm's parameters: `raise` is the shoulder's value straight out to the side, `bend` the
 * elbow's folded. `show` and `hide` are the parts of its pose group (pose3.json): rigs that draw an
 * arm several ways switch between them in their motions, and tracking moves only one of them.
 */
export interface ArmRig {
  shoulder?: string
  raise?: number
  elbow?: string
  bend?: number
  show?: string
  hide?: readonly string[]
}

/**
 * Arm parameters by model. Arms aren't standard in Live2D: each rig names and ranges its own, and
 * many (Hiyori, Haru) only switch between drawn arm poses, which tracking can't move. Seen on
 * Natori, 2026-12-05, idle motion off: arm set A is drawn at rest, and is the same on both sides
 * (ParamArmAL01/AR01 +30 out to the side, AL02/AR02 -40 folded up). His motions show other sets
 * (C, D on the left; B, E on the right) by part opacity, so while tracked, set A is kept shown.
 */
export const ARM_RIGS: ReadonlyArray<{ name: string; left: ArmRig; right: ArmRig }> = [
  {
    name: 'Natori',
    left: {
      shoulder: 'ParamArmAL01',
      raise: 30,
      elbow: 'ParamArmAL02',
      bend: -40,
      show: 'PartArmAL',
      hide: ['PartArmCL', 'PartArmDL'],
    },
    right: {
      shoulder: 'ParamArmAR01',
      raise: 30,
      elbow: 'ParamArmAR02',
      bend: -40,
      show: 'PartArmAR',
      hide: ['PartArmBR', 'PartArmER'],
    },
  },
]

const MIN_VISIBILITY = 0.5

function point(lms: readonly PoseLandmark[], i: number): [number, number] | null {
  const p = lms[i]
  if (
    !p ||
    typeof p.x !== 'number' ||
    typeof p.y !== 'number' ||
    !Number.isFinite(p.x) ||
    !Number.isFinite(p.y)
  )
    return null
  if (typeof p.visibility === 'number' && p.visibility < MIN_VISIBILITY) return null
  return [p.x, p.y]
}

/**
 * How far one arm is raised and bent, 0–1, from Pose's landmarks (shoulder, elbow, wrist): World
 * Landmarks (metres, so the camera's aspect doesn't squash the angles) or Landmarks, both with x
 * toward the image's right (the person's left) and y down. Raise is
 * 0 hanging down and 1 straight out to the side (negative across the body); bend 0 straight and 1
 * folded. `outward` is +1 when that side's outside is toward the image's right. Null when the
 * shoulder or elbow can't be seen.
 */
export function armPose(
  lms: readonly PoseLandmark[],
  shoulder: number,
  elbow: number,
  wrist: number,
  outward: 1 | -1
): { raise: number; bend: number } | null {
  const s = point(lms, shoulder)
  const e = point(lms, elbow)
  if (!s || !e) return null
  const ux = (e[0] - s[0]) * outward
  const uy = e[1] - s[1]
  const raise = clamp(Math.atan2(ux, uy) / (Math.PI / 2), -0.5, 1)
  const w = point(lms, wrist)
  let bend = 0
  if (w) {
    const fx = (w[0] - e[0]) * outward
    const fy = w[1] - e[1]
    const cos = (ux * fx + uy * fy) / (Math.hypot(ux, uy) * Math.hypot(fx, fy) || 1)
    bend = clamp(Math.acos(clamp(cos, -1, 1)) / ((Math.PI * 3) / 4), 0, 1)
  }
  return { raise, bend }
}

/**
 * The arms as parameter values for the first rig in ARM_RIGS the model has (`has` its parameter
 * ids). Pose's left is the person's own; mirrored, it moves the character's right arm, like a
 * reflection, as the face's left and right swap. An arm that can't be seen is left out, so the
 * model's own motion moves it.
 */
export function armParams(
  lms: unknown,
  mirror: boolean,
  has: ReadonlySet<string>
): Record<string, number> {
  const out: Record<string, number> = {}
  if (!Array.isArray(lms) || lms.length < 17) return out
  const ids = (r: ArmRig) => [r.shoulder, r.elbow].filter((x): x is string => !!x)
  const rig = ARM_RIGS.find((r) => [...ids(r.left), ...ids(r.right)].every((id) => has.has(id)))
  if (!rig) return out
  // In the camera's image the person's left side is on the right.
  const personLeft = armPose(lms as PoseLandmark[], 11, 13, 15, 1)
  const personRight = armPose(lms as PoseLandmark[], 12, 14, 16, -1)
  const sides: Array<[ArmRig, { raise: number; bend: number } | null]> = mirror
    ? [
        [rig.right, personLeft],
        [rig.left, personRight],
      ]
    : [
        [rig.left, personLeft],
        [rig.right, personRight],
      ]
  for (const [arm, pose] of sides) {
    if (!pose) continue
    if (arm.shoulder) out[arm.shoulder] = pose.raise * (arm.raise ?? 0) || 0
    if (arm.elbow) out[arm.elbow] = pose.bend * (arm.bend ?? 0) || 0
    // Cubism's pose reads a part's visibility from a value under the part's id, as motions write it.
    if (arm.show) out[arm.show] = 1
    for (const part of arm.hide ?? []) out[part] = 0
  }
  return out
}
