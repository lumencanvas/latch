import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { THREE } from '@/services/visual/ThreeRenderer'
import { avatarOf } from '@/services/visual/avatars'
import type { Avatar } from '@hackbuild/avatar/three'
import type { Breath, Face, GazeController, GazeMode } from '@hackbuild/presence'
import type { GazeRig } from '@hackbuild/presence/three'

/**
 * Alive (parity plan 6.3): a standing avatar that looks present, by `@hackbuild/presence`. Arms come
 * down from the T pose, the chest breathes, eyes and head turn toward a point with the small
 * look-aways and saccades people make, it blinks, and its face rests at a slight smile or eases into
 * a mood. Breath and gaze are added on top of whatever pose the avatar has (a Clip Player before it
 * keeps its animation); what Alive added last frame is taken off first, so nothing accumulates.
 * Its face owns the moods and the blink: with Alive wired in, set the mood here.
 */

interface PresenceLib {
  GazeController: typeof import('@hackbuild/presence').GazeController
  Breath: typeof import('@hackbuild/presence').Breath
  Face: typeof import('@hackbuild/presence').Face
  applyPose: typeof import('@hackbuild/presence/three').applyPose
  applyGaze: typeof import('@hackbuild/presence/three').applyGaze
  restStanceFromThree: typeof import('@hackbuild/presence/three').restStanceFromThree
  seededRng: typeof import('@hackbuild/organic').seededRng
}

let loading: Promise<PresenceLib> | null = null
let lib: PresenceLib | null = null

/** The library, loaded once with the first Alive node; null until it has arrived. */
export function loadPresence(): Promise<PresenceLib> {
  if (!loading) {
    const p = Promise.all([import('@hackbuild/presence'), import('@hackbuild/presence/three'), import('@hackbuild/organic')]).then(
      ([core, three, organic]) =>
        (lib = {
          GazeController: core.GazeController,
          Breath: core.Breath,
          Face: core.Face,
          applyPose: three.applyPose,
          applyGaze: three.applyGaze,
          restStanceFromThree: three.restStanceFromThree,
          seededRng: organic.seededRng,
        }),
    )
    loading = p
    p.catch(() => {
      if (loading === p) loading = null
    })
  }
  return loading
}

const ARMS = ['leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm'] as const
const ZERO_ROOT = new Float32Array(3)
const X_AXIS = new THREE.Vector3(1, 0, 0)

interface AliveState {
  avatar: Avatar
  gaze: GazeController
  breath: Breath
  face: Face
  /** Expression names the face wrote, to put back to 0 when Alive goes. */
  written: Set<string>
  rig: GazeRig | null
  chest: THREE.Object3D | null
  arms: { bones: THREE.Object3D[]; down: Float32Array; rest: THREE.Quaternion[] } | null
  armsDown: boolean
  /** Bones Alive adds to (neck, head, chest): the pose under its addition, and what it left. */
  additive: THREE.Object3D[]
  base: Map<THREE.Object3D, THREE.Quaternion>
  wrote: Map<THREE.Object3D, THREE.Quaternion>
  mood: string
}

function release(st: AliveState): void {
  for (const [bone, q] of st.wrote) if (bone.quaternion.equals(q)) bone.quaternion.copy(st.base.get(bone) ?? q)
  if (st.arms && st.armsDown) st.arms.bones.forEach((b, i) => b.quaternion.copy(st.arms!.rest[i]))
  for (const name of st.written) st.avatar.expressions.setValue(name, 0)
}

export const aliveStates = defineNodeState<AliveState>({ label: 'avatar-presence', dispose: release })

function setup(l: PresenceLib, avatar: Avatar, seed: string): AliveState {
  const b = avatar.bones as Partial<Record<string, THREE.Object3D>>
  const written = new Set<string>()
  const face = new l.Face({ setValue: (name, w) => { written.add(name); avatar.expressions.setValue(name, w) } })
  const present = ARMS.filter((n) => b[n])
  const armBones = present.map((n) => b[n] as THREE.Object3D)
  const arms = armBones.length
    ? {
        bones: armBones,
        down: l.restStanceFromThree(armBones, present).rotations.slice(0, armBones.length * 4),
        rest: armBones.map((x) => x.quaternion.clone()),
      }
    : null
  const chest = b.chest ?? b.spine ?? null
  const rig: GazeRig | null = b.head ? { head: b.head, neck: b.neck ?? null, leftEye: b.leftEye ?? null, rightEye: b.rightEye ?? null } : null
  return {
    avatar,
    gaze: new l.GazeController({ rng: l.seededRng(`gaze:${seed}`) }),
    breath: new l.Breath(l.seededRng(`breath:${seed}`)),
    face,
    written,
    rig,
    chest,
    arms,
    armsDown: false,
    additive: [rig?.neck, rig?.head, chest].filter((x): x is THREE.Object3D => !!x),
    base: new Map(),
    wrote: new Map(),
    mood: '',
  }
}

const MOODS = ['neutral', 'happy', 'sad', 'angry', 'relaxed', 'surprised']
const label = (s: string) => s[0].toUpperCase() + s.slice(1)

const definition: NodeDefinition = {
  id: 'avatar-presence',
  name: 'Alive',
  version: '1.0.0',
  category: 'characters',
  description: 'Makes an avatar look present: arms down, breathing, blinking, looking around, a mood on its face',
  icon: 'heart-pulse',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'object', type: 'object3d', label: 'Avatar', description: 'From an Avatar node' },
    { id: 'lookX', type: 'number', label: 'Look X' },
    { id: 'lookY', type: 'number', label: 'Look Y' },
    { id: 'lookZ', type: 'number', label: 'Look Z' },
    { id: 'mood', type: 'string', label: 'Mood', description: 'happy, sad, angry, relaxed, surprised or neutral; overrides the control' },
    { id: 'amount', type: 'number', label: 'Amount', description: 'How strong the mood is, 0–1' },
    { id: 'mode', type: 'string', label: 'Mode', description: 'listen, talk or think; overrides the control' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Avatar', description: 'The same avatar: on to Scene 3D' },
    { id: 'blink', type: 'number', label: 'Blink', description: 'How closed the eyes are, 0–1' },
    { id: 'breath', type: 'number', label: 'Breath', description: 'How full the lungs are, 0–1' },
    { id: 'averted', type: 'boolean', label: 'Looking away' },
  ],
  controls: [
    { id: 'armsDown', type: 'toggle', label: 'Arms down', default: true, description: 'Out of the T pose; turn off when a Clip Player moves the arms' },
    { id: 'breathe', type: 'toggle', label: 'Breathe', default: true },
    { id: 'blink', type: 'toggle', label: 'Blink', default: true },
    { id: 'look', type: 'toggle', label: 'Look around', default: true, description: 'Eyes and head toward the Look point, with small glances away' },
    { id: 'lookX', type: 'number', label: 'Look X', default: 0, description: 'Where it looks, in metres from its feet: sideways (its left is +X)', props: { step: 0.1 } },
    { id: 'lookY', type: 'number', label: 'Look Y', default: 1.4, description: 'Height', props: { step: 0.1 } },
    { id: 'lookZ', type: 'number', label: 'Look Z', default: 2, description: 'In front of it', props: { step: 0.1 } },
    {
      id: 'mode', type: 'select', label: 'Mode', default: 'listen', description: 'How often it looks away: least when listening, most when thinking',
      props: { options: ['listen', 'talk', 'think'].map((m) => ({ value: m, label: label(m) })) },
    },
    { id: 'mood', type: 'select', label: 'Mood', default: 'neutral', description: 'Neutral rests at a slight smile', props: { options: MOODS.map((m) => ({ value: m, label: label(m) })) } },
    { id: 'amount', type: 'slider', label: 'Amount', default: 0.7, props: { min: 0, max: 1, step: 0.01 } },
  ],
  tags: ['alive', 'presence', 'idle', 'blink', 'breathe', 'breathing', 'gaze', 'look at', 'eyes', 'mood', 'emotion', 'avatar', 'character', 'vtuber', 'npc'],
  info: {
    overview:
      'Brings an avatar to life without any animation files: its arms come down from the T pose, its chest breathes, it blinks, and its eyes and head turn toward the Look point with the small glances away people make (more often in Talk and Think mode). Its face rests at a slight smile, or eases into the Mood you choose. Wire an Avatar into it and its output on to Scene 3D.',
    tips: [
      'Wire a webcam face position or a moving object into Look X/Y/Z so it follows someone.',
      'Alive owns the face\'s moods and blink: set the mood here. The Avatar\'s Expression still works for mouth shapes (aa, oh…).',
      'With a Clip Player before Alive, turn Arms down off; breathing and looking still play on top of the clip.',
      'Blink and Breath are outputs too: drive a light or a sound from them.',
    ],
    pairsWith: ['avatar', 'scene-3d', 'clip-player', 'mediapipe-face'],
  },
}

const scratch = { v: new THREE.Vector3(), q: new THREE.Quaternion() }

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const obj = ctx.inputs.get('object')
  const out = new Map<string, unknown>([['object', obj ?? null], ['blink', 0], ['breath', 0], ['averted', false]])
  if (!obj) return out
  const handle = avatarOf(obj)
  if (!handle) {
    out.set('_error', 'Wire an Avatar into Avatar (a plain 3D model has no face or skeleton to drive)')
    return out
  }
  const l = lib
  if (!l) {
    void loadPresence()
    return out
  }

  let st = aliveStates.get(ctx.nodeId)
  if (!st || st.avatar !== handle.avatar) {
    if (st) aliveStates.delete(ctx.nodeId)
    st = setup(l, handle.avatar, ctx.nodeId)
    aliveStates.set(ctx.nodeId, st)
  }
  const dt = Math.min(0.1, Math.max(0, ctx.deltaTime))

  // Take off what Alive added last frame, where no one has posed those bones since.
  for (const [bone, q] of st.wrote) {
    const base = st.base.get(bone)
    if (base && bone.quaternion.equals(q)) bone.quaternion.copy(base)
  }

  const armsDown = ctx.bool('armsDown', true)
  if (st.arms) {
    if (armsDown) l.applyPose({ rotations: st.arms.down, root: ZERO_ROOT }, st.arms.bones, null)
    else if (st.armsDown) st.arms.bones.forEach((b, i) => b.quaternion.copy(st!.arms!.rest[i]))
  }
  st.armsDown = armsDown

  for (const bone of st.additive) st.base.set(bone, bone.quaternion.clone())

  const breath = st.breath.update(dt)
  if (ctx.bool('breathe', true) && st.chest) st.chest.quaternion.premultiply(scratch.q.setFromAxisAngle(X_AXIS, -breath.chestPitch))

  const mode = ctx.str('mode', 'listen')
  st.gaze.setMode((mode === 'talk' || mode === 'think' ? mode : 'listen') as GazeMode)
  st.gaze.setTarget([ctx.num('lookX', 0), ctx.num('lookY', 1.4), ctx.num('lookZ', 2)])
  const root = handle.avatar.root
  const eye = st.rig ? root.worldToLocal(st.rig.head.getWorldPosition(scratch.v)) : scratch.v.set(0, 1.5, 0)
  const g = st.gaze.update(dt, [eye.x, eye.y, eye.z], 0)
  if (ctx.bool('look', true) && st.rig) l.applyGaze(g, st.rig)

  for (const bone of st.additive) st.wrote.set(bone, bone.quaternion.clone())

  const blink = ctx.bool('blink', true)
  st.face.blink = blink
  st.face.lid(g.blink)
  const mood = ctx.str('mood', 'neutral').trim().toLowerCase() || 'neutral'
  const amount = Math.min(1, Math.max(0, ctx.num('amount', 0.7)))
  const moodKey = `${mood}|${amount}`
  if (moodKey !== st.mood) {
    st.face.set(mood === 'neutral' ? null : mood, amount)
    st.mood = moodKey
  }
  st.face.update(dt)

  out.set('blink', blink ? g.blink : 0)
  out.set('breath', breath.fill)
  out.set('averted', g.averted)
  return out
}

export default defineNode({ definition, executor })
