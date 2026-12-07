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
  z?: unknown
  visibility?: unknown
}

/** A joint's furthest value one way, and the angle in degrees it draws there. */
export interface Reach {
  value: number
  angle: number
}

/**
 * One joint of an arm: its parameter, and how far it reaches away from the body (`outward`: the
 * shoulder out to the side, the elbow bent outward) and toward it (`inward`: the arm swung in front,
 * the forearm folded in). The angles are what the model draws, so the drawn arm follows yours as
 * far as the drawing goes and stops there.
 */
export interface ArmJoint {
  id: string
  outward: Reach
  inward: Reach
}

/**
 * One arm's joints. `show` and `hide` are the parts of its pose group (pose3.json): rigs that draw
 * an arm several ways switch between them in their motions, and tracking moves only one of them.
 * `raised` is a drawing of the hand held up, shown instead while yours is above your shoulder: the
 * joints can't lift the arm that far, and pushed to their ends they draw it straight out sideways.
 */
export interface ArmRig {
  shoulder?: ArmJoint
  elbow?: ArmJoint
  show?: string
  hide?: readonly string[]
  raised?: { show: string; hide: readonly string[] }
}

/**
 * Natori's arm set A, the same on both sides, measured on screen 2026-12-05 with idle, breath and
 * blink off: the shoulder runs -30 to 30, and 30 draws the arm 45° out from hanging, -30 a swing
 * about 15° in front of him; the elbow runs -40 to 10, and -40 folds the forearm about 130° in (hand
 * to chest), 10 bends it about 25° out. Values past those draw the same.
 */
const NATORI_SHOULDER = { outward: { value: 30, angle: 45 }, inward: { value: -30, angle: 15 } }
const NATORI_ELBOW = { outward: { value: 10, angle: 25 }, inward: { value: -40, angle: 130 } }

/**
 * Arm parameters by model. Arms aren't standard in Live2D: each rig names and ranges its own, and
 * many (Hiyori, Haru) only switch between drawn arm poses, which tracking can't move. Natori is
 * drawn at rest with arm set A on both sides; his motions show other sets by part opacity (on his
 * right, B a hand raised by his head and E a hand to his chin; on his left, C a hand across his
 * waist and D a hand held out, palm up), so while tracked, set A is kept shown, or for a raised hand
 * B on his right and D, the nearest he has, on his left (looked at on screen 2026-12-06).
 */
export const ARM_RIGS: ReadonlyArray<{ name: string; left: ArmRig; right: ArmRig }> = [
  {
    name: 'Natori',
    left: {
      shoulder: { id: 'ParamArmAL01', ...NATORI_SHOULDER },
      elbow: { id: 'ParamArmAL02', ...NATORI_ELBOW },
      show: 'PartArmAL',
      hide: ['PartArmCL', 'PartArmDL'],
      raised: { show: 'PartArmDL', hide: ['PartArmAL', 'PartArmCL'] },
    },
    right: {
      shoulder: { id: 'ParamArmAR01', ...NATORI_SHOULDER },
      elbow: { id: 'ParamArmAR02', ...NATORI_ELBOW },
      show: 'PartArmAR',
      hide: ['PartArmBR', 'PartArmER'],
      raised: { show: 'PartArmBR', hide: ['PartArmAR', 'PartArmER'] },
    },
  },
]

/** The arm drawings the rigs show and hide: switched at once, not eased (Cubism's pose fades them). */
export const ARM_PARTS: ReadonlySet<string> = new Set(
  ARM_RIGS.flatMap((r) =>
    [r.left, r.right].flatMap((a) => [a.show, ...(a.hide ?? []), a.raised?.show, ...(a.raised?.hide ?? [])])
  ).filter((x): x is string => !!x)
)

const MIN_VISIBILITY = 0.5
const DEG = 180 / Math.PI
/** Below this share of its length in the picture, a limb points mostly at or away from the camera. */
const IN_PICTURE = 0.5
/** A forearm turning less than this (sine) sideways in the picture bends toward or away from the camera. */
const SIDEWAYS = Math.sin(15 / DEG)
/** A hand this far (in upper-arm lengths) above its shoulder is raised; once raised, until it is back below. */
const RAISED = 0.25
const LOWERED = 0

type Pt = [number, number, number | null]

function point(lms: readonly PoseLandmark[], i: number): Pt | null {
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
  return [p.x, p.y, typeof p.z === 'number' && Number.isFinite(p.z) ? p.z : null]
}

/**
 * One arm from Pose's landmarks (shoulder, elbow, wrist), as two angles in degrees, positive away
 * from the body: `shoulder` from hanging (out to the side; negative swung in front), `elbow` the
 * forearm's bend (outward; negative folded in), and `lift`, how far the hand is above the shoulder
 * in upper-arm lengths (0 when the wrist can't be seen).
 * World Landmarks (metres, so the camera's aspect doesn't squash the angles) or Landmarks, both with
 * x toward the image's right (the person's left), y down and z away from the camera; `outward` is +1
 * when that side's outside is toward the image's right, so both arms read the same way. Null when
 * the shoulder or elbow can't be seen.
 *
 * A 2D character's arms move in the picture's plane, so the angles are read there, except where
 * the picture can't tell: an upper arm pointing mostly at the camera is in front of the body, which
 * a character draws as the arm swung in front (by how far it is from hanging), with its forearm
 * folded in; one pointing mostly away hangs. (It read as raised, which flung a character's arms
 * straight out whenever your elbows came forward, as they do at a desk.)
 */
export function armPose(
  lms: readonly PoseLandmark[],
  shoulder: number,
  elbow: number,
  wrist: number,
  outward: 1 | -1
): { shoulder: number; elbow: number; lift: number } | null {
  const s = point(lms, shoulder)
  const e = point(lms, elbow)
  if (!s || !e) return null
  const u = [(e[0] - s[0]) * outward, e[1] - s[1], s[2] !== null && e[2] !== null ? e[2] - s[2] : 0]
  const flat = Math.hypot(u[0], u[1])
  const long = Math.hypot(u[0], u[1], u[2])
  let shoulderAngle: number
  const endOn = flat < IN_PICTURE * long
  const forward = endOn && u[2] < 0
  if (endOn) {
    shoulderAngle = forward ? -Math.acos(clamp(u[1] / long, -1, 1)) * DEG : 0
  } else {
    shoulderAngle = Math.atan2(u[0], u[1]) * DEG
    // Up and in (past horizontal, across the head) is still up: atan2 would put it at -90…-180.
    if (shoulderAngle < -90) shoulderAngle += 360
  }

  let elbowAngle = 0
  let lift = 0
  const w = point(lms, wrist)
  if (w) {
    lift = (s[1] - w[1]) / long || 0
    const f = [
      (w[0] - e[0]) * outward,
      w[1] - e[1],
      e[2] !== null && w[2] !== null ? w[2] - e[2] : 0,
    ]
    const fLong = Math.hypot(f[0], f[1], f[2])
    const bend =
      Math.acos(clamp((u[0] * f[0] + u[1] * f[1] + u[2] * f[2]) / (long * fLong || 1), -1, 1)) * DEG
    // Turning toward the body is positive here (x outward, y down).
    const turn = u[0] * f[1] - u[1] * f[0]
    // Sideways in the picture by its whole length: a forearm toward the camera has no side to take.
    const out = !endOn && turn < -SIDEWAYS * flat * fLong
    elbowAngle = (out ? bend : -bend) || 0
  }
  return { shoulder: shoulderAngle, elbow: elbowAngle, lift }
}

/** A joint's value for an angle: as far as the model draws it, then held there. */
function reach(joint: ArmJoint, angle: number): number {
  const r = angle >= 0 ? joint.outward : joint.inward
  return r.value * Math.min(1, Math.abs(angle) / r.angle) || 0
}

/**
 * The arms as parameter values for the first rig in ARM_RIGS the model has (`has` its parameter
 * ids). Pose's left is the person's own; mirrored, it moves the character's right arm, like a
 * reflection, as the face's left and right swap. An arm that can't be seen is left out, so the
 * model's own motion moves it. `was` is what it gave last time, so a raised hand stays raised until
 * it is back below the shoulder rather than flickering between drawings at the line.
 */
export function armParams(
  lms: unknown,
  mirror: boolean,
  has: ReadonlySet<string>,
  was?: ReadonlyMap<string, number>
): Record<string, number> {
  const out: Record<string, number> = {}
  if (!Array.isArray(lms) || lms.length < 17) return out
  const ids = (r: ArmRig) => [r.shoulder?.id, r.elbow?.id].filter((x): x is string => !!x)
  const rig = ARM_RIGS.find((r) => [...ids(r.left), ...ids(r.right)].every((id) => has.has(id)))
  if (!rig) return out
  // In the camera's image the person's left side is on the right.
  const personLeft = armPose(lms as PoseLandmark[], 11, 13, 15, 1)
  const personRight = armPose(lms as PoseLandmark[], 12, 14, 16, -1)
  const sides: Array<[ArmRig, ReturnType<typeof armPose>]> = mirror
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
    // The joints follow even while a raised drawing shows, so the arm comes back where yours is.
    if (arm.shoulder) out[arm.shoulder.id] = reach(arm.shoulder, pose.shoulder)
    if (arm.elbow) out[arm.elbow.id] = reach(arm.elbow, pose.elbow)
    const raised = arm.raised && pose.lift > (was?.get(arm.raised.show) === 1 ? LOWERED : RAISED)
    const drawing: { show?: string; hide?: readonly string[] } = raised ? arm.raised! : arm
    // Cubism's pose reads a part's visibility from a value under the part's id, as motions write it.
    if (drawing.show) out[drawing.show] = 1
    for (const part of drawing.hide ?? []) out[part] = 0
  }
  return out
}
