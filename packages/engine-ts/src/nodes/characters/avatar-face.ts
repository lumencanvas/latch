import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { THREE } from '@/services/visual/ThreeRenderer'
import { avatarOf } from '@/services/visual/avatars'
import { PoseLayer } from '../../services/visual/poseLayer'
import { ARKIT_COMPOSITES } from '@hackbuild/rig/expressions'
import type { Avatar } from '@hackbuild/avatar/three'
import { FACE_PRESETS, FaceSolver, ease, mirrorShapes } from '@/registry/characters/avatar-face/logic'
import declaration from '@/registry/characters/avatar-face/node'

/**
 * Face → Avatar (parity plan 6.2): a tracked face drives an avatar, VTuber style. Face Mesh's
 * blendshapes become the avatar's expressions (the VRM presets, solved together from ARKit's 52
 * shapes by `@hackbuild/rig`'s table; or the ARKit names themselves for "Perfect Sync" avatars),
 * and its head rotation turns the neck and head, added to the pose (PoseLayer). Mirror (on by
 * default) makes the avatar move like a reflection. Smoothing steadies the tracking; when the face
 * is lost everything eases back.
 */

interface FaceState {
  avatar: Avatar
  solver: FaceSolver
  layer: PoseLayer
  /** Smoothed expression weights by name, and the smoothed head turn (radians). */
  values: Map<string, number>
  yaw: number
  pitch: number
  roll: number
}

function release(st: FaceState): void {
  st.layer.release()
  for (const name of st.values.keys()) st.avatar.expressions.setValue(name, 0)
}

export const faceStates = defineNodeState<FaceState>({ label: 'avatar-face', dispose: release })

const DEG = Math.PI / 180
/** Presets it holds at 0 while tracking, so nothing before it (Alive's resting face, its blink) shows through. */
const HELD = ['relaxed', 'blink']
const euler = new THREE.Euler(0, 0, 0, 'YXZ')
const q = new THREE.Quaternion()

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const obj = ctx.inputs.get('object')
  const out = new Map<string, unknown>([['object', obj ?? null], ['detected', false]])
  if (!obj) {
    faceStates.delete(ctx.nodeId) // unwired: let go of the face and head
    return out
  }
  const avatar = avatarOf(obj)?.avatar
  if (!avatar) {
    faceStates.delete(ctx.nodeId)
    out.set('_error', 'Wire an Avatar into Avatar (a plain 3D model has no face to drive)')
    return out
  }

  let st = faceStates.get(ctx.nodeId)
  if (!st || st.avatar !== avatar) {
    if (st) faceStates.delete(ctx.nodeId)
    st = { avatar, solver: new FaceSolver(FACE_PRESETS, ARKIT_COMPOSITES), layer: new PoseLayer(), values: new Map(), yaw: 0, pitch: 0, roll: 0 }
    faceStates.set(ctx.nodeId, st)
  }

  const dt = Math.min(0.1, Math.max(0, ctx.deltaTime))
  const smoothing = ctx.num('smoothing', 0.5)
  const mirror = ctx.bool('mirror', true)
  const raw = ctx.inputs.get('blendshapes')
  const rot = ctx.inputs.get('headRotation') as { pitch?: unknown; yaw?: unknown; roll?: unknown } | null | undefined
  // Degrees, or 0 for anything that isn't a finite number: one NaN eased into the head would stay
  // there for good (Face Mesh gave NaN for every face until 1.10.2, and the head vanished).
  const angle = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  const shapes = raw && typeof raw === 'object' && Object.keys(raw).length ? (raw as Record<string, number>) : null
  const detected = !!shapes || !!rot
  out.set('detected', detected)

  // Expressions. While tracking it owns the face: the ARKit scores (mirrored) as VRM presets or as
  // themselves, every preset it knows written each frame. Lost (or Expressions off), what it drove
  // eases to 0 and is then let go, so what comes before it (Alive, the Avatar's own) shows again.
  const owned = new Map<string, number>()
  if (shapes && ctx.bool('face', true)) {
    const scores = mirror ? mirrorShapes(shapes) : shapes
    const w = ctx.bool('perfectSync', false) ? null : st.solver.solve(scores)
    FACE_PRESETS.forEach((p, i) => owned.set(p, w ? w[i] : 0))
    for (const p of HELD) owned.set(p, 0)
    if (!w) for (const [name, v] of Object.entries(scores)) owned.set(name, Math.min(1, Math.max(0, v)))
  }
  for (const name of new Set([...owned.keys(), ...st.values.keys()])) {
    const v = ease(st.values.get(name) ?? 0, owned.get(name) ?? 0, smoothing, dt)
    if (!owned.has(name) && v < 1e-3) {
      avatar.expressions.setValue(name, 0)
      st.values.delete(name)
      continue
    }
    st.values.set(name, v)
    avatar.expressions.setValue(name, v)
  }

  // Head: Face Mesh gives degrees; a reflection turns and tilts the other way.
  const s = mirror ? -1 : 1
  const turn = ctx.bool('head', true) && rot ? Math.max(0, ctx.num('turn', 1)) : 0
  st.yaw = ease(st.yaw, s * angle(rot?.yaw) * DEG * turn, smoothing, dt)
  st.pitch = ease(st.pitch, (ctx.bool('flipPitch', false) ? -1 : 1) * angle(rot?.pitch) * DEG * turn, smoothing, dt)
  st.roll = ease(st.roll, s * angle(rot?.roll) * DEG * turn, smoothing, dt)
  const b = avatar.bones as Partial<Record<string, THREE.Object3D>>
  const chain = [b.neck, b.head].filter((x): x is THREE.Object3D => !!x)
  if (chain.length) {
    st.layer.begin(chain)
    const shares = chain.length === 2 ? [0.4, 0.6] : [1]
    chain.forEach((bone, i) => {
      euler.set(st!.pitch * shares[i], st!.yaw * shares[i], st!.roll * shares[i])
      bone.quaternion.premultiply(q.setFromEuler(euler))
    })
    st.layer.end(chain)
  }
  return out
}

export default defineNode({ ...declaration, executor })
