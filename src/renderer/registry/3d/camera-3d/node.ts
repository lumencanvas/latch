import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getThreeRenderer } from '@/services/visual/ThreeRenderer'
import { defineNodeState } from '@/engine/nodeState'
import { resetListener, setListenerPose } from '@/services/audio/listener'
import { Follow, FirstPerson, Orbit, Shake, type CameraLike, type V3 } from '@hackbuild/cameras'
import { THREE } from '@/services/visual/ThreeRenderer'

/**
 * Cameras that hold the audio listener. Letting go (toggle off, delete, Stop) puts it back at rest,
 * so 3D Panner sounds aren't left heard from a camera that's gone.
 */
export const listenerHolders = defineNodeState<true>({ label: 'camera-audio-listener', dispose: () => resetListener() })

/**
 * Camera modes (parity plan 5.3), driven by @hackbuild/cameras. Its rigs write a camera-like
 * object; here they write a recorder, and its position and look-at point go through the same
 * camera path as Fixed. Each node keeps its own rig (their damping has state) and its own seeded
 * shake stream.
 */
interface Rig {
  mode: string
  rec: CameraLike & { target: V3 }
  follow: Follow | null
  orbit: Orbit | null
  eye: FirstPerson | null
  shake: Shake
  /** Auto-rotate's turn so far, radians, kept within one turn. */
  spin: number
  snapped: boolean
}
export const cameraRigs = defineNodeState<Rig>({ label: 'camera-3d-rig' })

function recorder(): Rig['rec'] {
  const rec = {
    aspect: 1,
    fov: 50,
    target: { x: 0, y: 0, z: 0 },
    position: { x: 0, y: 0, z: 0, set(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z } },
    lookAt(x: number, y: number, z: number) { rec.target = { x, y, z } },
  }
  return rec
}

const DEG = Math.PI / 180
const ORBITING = { mode: { in: ['orbit', 'first-person'] } }

const definition: NodeDefinition = {
  id: 'camera-3d',
  name: 'Camera 3D',
  version: '1.0.0',
  category: '3d',
  description: 'Perspective or orthographic camera',
  icon: 'camera',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'posX', type: 'number', label: 'Pos X' },
    { id: 'posY', type: 'number', label: 'Pos Y' },
    { id: 'posZ', type: 'number', label: 'Pos Z' },
    { id: 'targetX', type: 'number', label: 'Target X' },
    { id: 'targetY', type: 'number', label: 'Target Y' },
    { id: 'targetZ', type: 'number', label: 'Target Z' },
    { id: 'yaw', type: 'number', label: 'Yaw', description: 'Degrees around; overrides the Yaw control', when: ORBITING },
    { id: 'pitch', type: 'number', label: 'Pitch', description: 'Degrees up; overrides the Pitch control', when: ORBITING },
    { id: 'distance', type: 'number', label: 'Distance', description: 'Overrides the Distance control', when: { mode: { in: ['orbit', 'follow'] } } },
    { id: 'follow', type: 'object3d', label: 'Follow', description: 'The object to follow (its heading too)', when: { mode: 'follow' } },
    { id: 'shake', type: 'trigger', label: 'Shake', description: 'A jolt of camera shake, dying away' },
  ],
  outputs: [
    { id: 'camera', type: 'camera3d', label: 'Camera' },
  ],
  controls: [
    {
      id: 'mode', type: 'select', label: 'Mode', default: 'fixed', description: 'Fixed: Position looking at Target. Orbit: around Target. Follow: behind an object. First person: from Position, looking by Yaw and Pitch',
      props: { options: [{ value: 'fixed', label: 'Fixed' }, { value: 'orbit', label: 'Orbit' }, { value: 'follow', label: 'Follow' }, { value: 'first-person', label: 'First person' }] },
    },
    { id: 'yaw', type: 'number', label: 'Yaw (°)', default: 0, description: '0 looks at the front (from +Z)', when: ORBITING, props: { min: -360, max: 360, step: 1 } },
    { id: 'pitch', type: 'number', label: 'Pitch (°)', default: 20, description: 'Up from level', when: ORBITING, props: { min: -85, max: 85, step: 1 } },
    { id: 'distance', type: 'number', label: 'Distance', default: 6, description: 'From Target (orbit) or behind the object (follow)', when: { mode: { in: ['orbit', 'follow'] } }, props: { min: 0.1, max: 1000, step: 0.1 } },
    { id: 'autoRotate', type: 'number', label: 'Auto-rotate (°/s)', default: 0, description: 'Keeps turning around Target', when: { mode: 'orbit' }, props: { min: -360, max: 360, step: 1 } },
    { id: 'shakeAmount', type: 'number', label: 'Shake Amount', default: 0.3, description: 'How hard Shake jolts it', props: { min: 0, max: 5, step: 0.01 } },
    { id: 'type', type: 'select', label: 'Type', default: 'perspective', props: { options: ['perspective', 'orthographic'] } },
    { id: 'fov', type: 'number', label: 'FOV', default: 50, props: { min: 10, max: 120 } },
    { id: 'near', type: 'number', label: 'Near', default: 0.1 },
    { id: 'far', type: 'number', label: 'Far', default: 1000 },
    { id: 'orthoSize', type: 'number', label: 'Ortho Size', default: 5 },
    { id: 'posX', type: 'number', label: 'Position X', default: 0 },
    { id: 'posY', type: 'number', label: 'Position Y', default: 2 },
    { id: 'posZ', type: 'number', label: 'Position Z', default: 5 },
    { id: 'targetX', type: 'number', label: 'Target X', default: 0 },
    { id: 'targetY', type: 'number', label: 'Target Y', default: 0 },
    { id: 'targetZ', type: 'number', label: 'Target Z', default: 0 },
    { id: 'audioListener', type: 'toggle', label: 'Audio Listener', default: false, description: 'Hear 3D Panner sounds from this camera\'s position and direction (one camera at a time)' },
  ],
  tags: ['camera', '3d', 'view', 'perspective', 'orthographic', 'lens', 'orbit', 'follow', 'chase cam', 'first person', 'fps', 'shake', 'turntable'],
  info: {
    overview: 'Defines the viewpoint used to render a 3D scene, in perspective (with foreshortening, like an eye) or orthographic (parallel lines stay parallel). Mode sets how it moves: Fixed sits at Position looking at Target; Orbit circles Target at a Yaw, Pitch and Distance (Auto-rotate makes a turntable); Follow trails behind a wired object, smoothly, turning with it; First person looks out from Position by Yaw and Pitch. Shake jolts it, dying away. Connect it to Render 3D alongside a scene.',
    tips: [
      'Orbit with Pointer X into Yaw and Y into Pitch lets you look around a model by moving the mouse.',
      'Follow a Transform 3D that you move to make a chase camera; it turns as the object turns.',
      'Shake from an Edge on the audio level jolts the view on every beat.',
      'Lower the FOV (30-40) for a telephoto look or raise it (90+) for a wide-angle feel.',
      'Switch to orthographic mode for UI mockups or isometric game views.',
      'Animate the position inputs with an LFO or time node to create camera sweeps.',
      'Turn on Audio listener so 3D Panner sounds are heard from where the camera is, facing where it looks.',
    ],
    pairsWith: ['render-3d', 'scene-3d', 'transform-3d'],
  },
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const renderer = getThreeRenderer()

  const cameraType = (ctx.controls.get('type') as 'perspective' | 'orthographic') ?? 'perspective'
  const fov = (ctx.controls.get('fov') as number) ?? 50
  const near = (ctx.controls.get('near') as number) ?? 0.1
  const far = (ctx.controls.get('far') as number) ?? 1000
  const orthoSize = (ctx.controls.get('orthoSize') as number) ?? 5

  // Get position from inputs or controls
  let posX = (ctx.inputs.get('posX') as number) ?? (ctx.controls.get('posX') as number) ?? 0
  let posY = (ctx.inputs.get('posY') as number) ?? (ctx.controls.get('posY') as number) ?? 2
  let posZ = (ctx.inputs.get('posZ') as number) ?? (ctx.controls.get('posZ') as number) ?? 5

  // Get target from inputs or controls
  let targetX = (ctx.inputs.get('targetX') as number) ?? (ctx.controls.get('targetX') as number) ?? 0
  let targetY = (ctx.inputs.get('targetY') as number) ?? (ctx.controls.get('targetY') as number) ?? 0
  let targetZ = (ctx.inputs.get('targetZ') as number) ?? (ctx.controls.get('targetZ') as number) ?? 0

  const placed = applyMode(ctx, [posX, posY, posZ], [targetX, targetY, targetZ])
  posX = placed[0]; posY = placed[1]; posZ = placed[2]
  targetX = placed[3]; targetY = placed[4]; targetZ = placed[5]

  const camera = renderer.getOrCreateCamera(ctx.nodeId, cameraType, {
    fov,
    near,
    far,
    orthoSize,
    position: [posX, posY, posZ],
    target: [targetX, targetY, targetZ],
  })

  // 3D Panner sounds are heard from this camera (the context has one listener).
  if (ctx.bool('audioListener', false)) {
    listenerHolders.set(ctx.nodeId, true)
    setListenerPose([posX, posY, posZ], [targetX, targetY, targetZ])
  } else if (listenerHolders.has(ctx.nodeId)) listenerHolders.delete(ctx.nodeId)

  const outputs = new Map<string, unknown>()
  outputs.set('camera', camera)
  return outputs
}

/** Where the mode puts the camera this frame: [position…, target…]. Fixed keeps them as given. */
function applyMode(ctx: ExecutionContext, pos: [number, number, number], target: [number, number, number]): number[] {
  const mode = ctx.str('mode', 'fixed')
  const dt = Math.max(0, Math.min(0.1, ctx.deltaTime))
  let rig = cameraRigs.get(ctx.nodeId)
  if (!rig) {
    let seed = 1 + (Array.from(ctx.nodeId).reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7) >>> 0) % 2147483646
    const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    rig = { mode: '', rec: recorder(), follow: null, orbit: null, eye: null, shake: new Shake(rng), spin: 0, snapped: false }
    cameraRigs.set(ctx.nodeId, rig)
  }
  if (rig.mode !== mode) {
    rig.mode = mode
    rig.snapped = false
  }
  const rec = rig.rec
  const yaw = (ctx.num('yaw', 0) + 180) * DEG // 0 = from the front (+Z); the rigs count 0 from behind
  const pitch = ctx.num('pitch', 20) * DEG
  const distance = Math.max(0.1, ctx.num('distance', 6))
  let pos3 = pos
  let tgt3 = target

  if (mode === 'orbit') {
    rig.orbit ??= new Orbit(rec)
    const o = rig.orbit
    o.limits.minPitch = -1.5
    o.limits.maxPitch = 1.5
    o.limits.minDist = 0.1
    o.limits.maxDist = 1e6
    // Auto-rotate keeps adding to the wired or set yaw.
    rig.spin = (rig.spin + ctx.num('autoRotate', 0) * DEG * dt) % (Math.PI * 2)
    o.yaw = yaw + rig.spin
    o.pitch = Math.max(-1.5, Math.min(1.5, pitch))
    o.dist = distance
    o.target = { x: target[0], y: target[1], z: target[2] }
    o.apply()
    pos3 = [rec.position.x, rec.position.y, rec.position.z]
    tgt3 = [rec.target.x, rec.target.y, rec.target.z]
  } else if (mode === 'follow') {
    const obj = ctx.inputs.get('follow')
    if (obj instanceof THREE.Object3D) {
      rig.follow ??= new Follow(rec)
      rig.follow.o.distance = distance
      const p = new THREE.Vector3()
      obj.getWorldPosition(p)
      const q = new THREE.Quaternion()
      obj.getWorldQuaternion(q)
      const heading = new THREE.Euler().setFromQuaternion(q, 'YXZ').y
      rig.follow.update({ x: p.x, y: p.y, z: p.z }, heading, dt, !rig.snapped)
      rig.snapped = true
      pos3 = [rec.position.x, rec.position.y, rec.position.z]
      tgt3 = [rec.target.x, rec.target.y, rec.target.z]
    }
  } else if (mode === 'first-person') {
    rig.eye ??= new FirstPerson(rec, null, 0, 0) // no character: the eye is exactly at Position
    rig.eye.place({ x: pos[0], y: pos[1], z: pos[2] }, yaw, pitch)
    pos3 = [rec.position.x, rec.position.y, rec.position.z]
    tgt3 = [rec.target.x, rec.target.y, rec.target.z]
  }

  // Shake: a trigger kicks, the jolt dies away; it moves the eye, not where it looks.
  const shakeIn = ctx.trig('shake')
  // The rig caps a kick at its max (1 by default): let the control's whole range through.
  if (shakeIn) rig.shake.kick(Math.min(5, Math.max(0, ctx.num('shakeAmount', 0.3))), 5)
  const jolt = rig.shake.step(dt)
  return [pos3[0] + jolt.x, pos3[1] + jolt.y, pos3[2] + jolt.z, tgt3[0], tgt3[1], tgt3[2]]
}

export default defineNode({ definition, executor })
