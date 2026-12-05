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
