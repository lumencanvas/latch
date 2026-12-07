import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { press } from '@/engine/nodePresses'
import { THREE } from '@/services/visual/ThreeRenderer'
import type * as RAPIER from '@dimforge/rapier3d-compat'
import { fitCollider, forgetCollider, newContacts, shapeKey, swapCollider, type Contacts, type PhysicsWorld, type Shape } from '../physics'

/**
 * Physics Body (5.11): one 3D object's body in a Physics World. A falling body moves its object;
 * one that stays or follows goes where its object is put. Shared code is in ../physics.ts.
 */
const MOVES = [
  { value: 'dynamic', label: 'Falls (gravity, pushes)' },
  { value: 'fixed', label: 'Stays (walls, ramps)' },
  { value: 'kinematic', label: 'Follows its position' },
]
const SHAPES = [
  { value: 'box', label: 'Box (fits its bounds)' },
  { value: 'ball', label: 'Ball (fits its bounds)' },
  { value: 'hull', label: 'Hull (its outline, convex)' },
  { value: 'mesh', label: 'Mesh (its exact triangles)' },
]

const definition: NodeDefinition = {
  id: 'physics-body',
  name: 'Physics Body',
  version: '1.0.0',
  category: '3d',
  description: 'Gives a 3D object a body in a Physics World: it falls, bounces and collides, or stays put as a wall',
  icon: 'box',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'world', type: 'physics', label: 'World', required: true },
    { id: 'object', type: 'object3d', label: 'Object', required: true },
    { id: 'push', type: 'trigger', label: 'Push' },
    { id: 'pushX', type: 'number', label: 'Push X' },
    { id: 'pushY', type: 'number', label: 'Push Y' },
    { id: 'pushZ', type: 'number', label: 'Push Z' },
    { id: 'reset', type: 'trigger', label: 'Reset' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object' },
    { id: 'x', type: 'number', label: 'X' },
    { id: 'y', type: 'number', label: 'Y' },
    { id: 'z', type: 'number', label: 'Z' },
    { id: 'speed', type: 'number', label: 'Speed (m/s)' },
    { id: 'hit', type: 'trigger', label: 'Hit' },
    { id: 'touching', type: 'boolean', label: 'Touching' },
    { id: 'force', type: 'number', label: 'Force' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    { id: 'moves', type: 'select', label: 'Moves', default: 'dynamic', props: { options: MOVES } },
    { id: 'shape', type: 'select', label: 'Shape', default: 'box', props: { options: SHAPES }, description: 'Fitted to the object, scale included. Mesh is for bodies that stay or follow: a falling body that is a Mesh uses its Hull.' },
    { id: 'mass', type: 'number', label: 'Mass (kg)', default: 1, props: { min: 0.001, max: 10000, step: 0.1 }, when: { moves: 'dynamic' } },
    { id: 'bounce', type: 'slider', label: 'Bounce', default: 0.3, props: { min: 0, max: 1, step: 0.01 }, description: '0 lands dead, 1 bounces back as high. Two bodies bounce as the bouncier one.' },
    { id: 'friction', type: 'slider', label: 'Friction', default: 0.5, props: { min: 0, max: 2, step: 0.01 }, description: '0 slides like ice. Two bodies grip as the slipperier one.' },
    { id: 'drag', type: 'slider', label: 'Drag', default: 0, props: { min: 0, max: 5, step: 0.01 }, when: { moves: 'dynamic' }, description: 'Air resistance: slows it down, falling included (1 is floaty).' },
    { id: 'spinDrag', type: 'slider', label: 'Spin Drag', default: 0.05, props: { min: 0, max: 10, step: 0.01 }, when: { moves: 'dynamic' }, description: 'Slows its spinning, so a rolling ball comes to rest (3 stops one in a few metres; 0 rolls on for ever).' },
    { id: 'upright', type: 'toggle', label: 'Upright', default: false, when: { moves: 'dynamic' }, description: 'Never tips or spins: for a player or a character.' },
    { id: 'fast', type: 'toggle', label: 'Fast', default: false, when: { moves: 'dynamic' }, description: 'For something quick and small (a bullet, a ball shot hard): checks between steps so it can’t pass through a thin body that moves (walls that stay stop it anyway).' },
    { id: 'pushX', type: 'number', label: 'Push X', default: 0, props: { step: 0.1 } },
    { id: 'pushY', type: 'number', label: 'Push Y', default: 5, props: { step: 0.1 } },
    { id: 'pushZ', type: 'number', label: 'Push Z', default: 0, props: { step: 0.1 } },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'select', bind: 'moves', label: 'Moves' }] },
      { widgets: [{ type: 'select', bind: 'shape', label: 'Shape' }] },
      { widgets: [{ type: 'slider', bind: 'bounce', label: 'Bounce' }] },
      { widgets: [{ type: 'button', bind: 'push', label: 'Push' }, { type: 'button', bind: 'reset', label: 'Reset' }] },
      { surfaces: ['panel'], when: { moves: 'dynamic' }, widgets: [{ type: 'number', bind: 'mass', label: 'Mass (kg)' }] },
      { surfaces: ['panel'], widgets: [{ type: 'slider', bind: 'friction', label: 'Friction' }] },
      { surfaces: ['panel'], when: { moves: 'dynamic' }, widgets: [{ type: 'slider', bind: 'drag', label: 'Drag' }] },
      { surfaces: ['panel'], when: { moves: 'dynamic' }, widgets: [{ type: 'slider', bind: 'spinDrag', label: 'Spin Drag' }] },
      { surfaces: ['panel'], when: { moves: 'dynamic' }, widgets: [{ type: 'toggle', bind: 'upright', label: 'Upright' }] },
      { surfaces: ['panel'], when: { moves: 'dynamic' }, widgets: [{ type: 'toggle', bind: 'fast', label: 'Fast' }] },
      { surfaces: ['panel'], inline: true, widgets: [{ type: 'number', bind: 'pushX', label: 'Push X' }, { type: 'number', bind: 'pushY', label: 'Push Y' }, { type: 'number', bind: 'pushZ', label: 'Push Z' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['physics', 'rapier', 'rigid body', 'collider', 'gravity', 'fall', 'bounce', 'collision', 'push', 'impulse', 'game', '3d'],
  info: {
    overview:
      'Puts a 3D object in a Physics World: wire World from a Physics World node and Object from a Box 3D, a model or any 3D node, then Object on into Scene 3D. A body that Falls drops, bounces, tumbles and knocks others over; one that Stays is a wall, ramp or table; one that Follows its position goes wherever you put the object (a hand-tracked paddle) and shoves what falls. Its shape is fitted to the object. Push gives it a shove of Push X/Y/Z metres per second, whatever its mass. Hit fires when it lands on or runs into something, and Force says how hard (louder sounds for harder hits).',
    tips: [
      'A falling body starts where its object is: set that with Transform 3D (or the Box’s Pos inputs). Move it later and Reset to start from there.',
      'Hit → an envelope or a drum, Force → Remap → its volume: every landing makes a sound as hard as it hit.',
      'For a paddle, wire hand or mouse X/Y into the Transform 3D before a body that Follows its position.',
      'Wire the object straight into Scene 3D (or a Group 3D you don’t move): the body’s position is its place in the scene.',
      'A Mesh shape matches a model exactly, for a floor, a bowl or a track that Stays; falling things are Box, Ball or Hull.',
      'A ball rolls on and on across a flat floor: Spin Drag of 2–4 brings it to rest.',
    ],
    pairsWith: ['physics-world', 'transform-3d', 'box-3d', 'sphere-3d', 'scene-3d', 'gltf-loader'],
  },
}

interface Pose {
  p: THREE.Vector3
  q: THREE.Quaternion
}

interface BodyState {
  pw: PhysicsWorld | null
  body: RAPIER.RigidBody | null
  collider: RAPIER.Collider | null
  obj: THREE.Object3D | null
  /** Make the body anew when it changes: the world's, the object, Moves. */
  key: string
  /** Fit its collider again (in place: the body keeps moving) when it changes: Shape, the geometry, the scale. */
  shapeKey: string
  /** Material settings last applied (mass, bounce, friction, drag, upright, fast). */
  props: string
  /** Where its object was put (by the nodes before it): where a falling body starts, and where others go. */
  start: Pose
  /** Where it last put its object (a falling body), to tell its own write from another node's. */
  written: Pose | null
  contacts: Contacts
  note: string | null
  /** Hit was 1 last frame; a contact starting now waits a frame so it is a hit of its own. */
  hitLast: boolean
  hitWaiting: boolean
}

const sameV = (a: THREE.Vector3, b: THREE.Vector3) => a.x === b.x && a.y === b.y && a.z === b.z
const sameQ = (a: THREE.Quaternion, b: THREE.Quaternion) => a.x === b.x && a.y === b.y && a.z === b.z && a.w === b.w

/** Put a falling body's object back where it started (it has been moving it), and drop the body. */
function release(st: BodyState): void {
  if (st.obj && st.written) {
    st.obj.position.copy(st.start.p)
    st.obj.quaternion.copy(st.start.q)
  }
  st.written = null
  const pw = st.pw
  if (pw?.alive && st.body) {
    if (st.collider) forgetCollider(pw, st.collider.handle)
    pw.world.removeRigidBody(st.body)
  }
  st.body = null
  st.collider = null
  st.pw = null
  st.key = ''
  st.shapeKey = ''
  st.props = ''
  st.hitLast = false
  st.hitWaiting = false
  st.contacts.with.clear()
  st.contacts.pending = undefined
  st.contacts.started = 0
  st.contacts.force = 0
}

const bodies = defineNodeState<BodyState>({ label: 'physics-body', dispose: release })

function create(): BodyState {
  return {
    pw: null,
    body: null,
    collider: null,
    obj: null,
    key: '',
    shapeKey: '',
    props: '',
    start: { p: new THREE.Vector3(), q: new THREE.Quaternion() },
    written: null,
    contacts: newContacts(),
    note: null,
    hitLast: false,
    hitWaiting: false,
  }
}

const finiteV = (v: THREE.Vector3) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)
const finiteQ = (q: THREE.Quaternion) => Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.z) && Number.isFinite(q.w)

/**
 * Fit `st`'s collider to `obj` as `shape`, on the body it has: the body keeps moving (an object
 * pulsing with the music still falls) and its contacts carry over. A new collider each time, since
 * Rapier 0.21's `setShape` changes the shape it reports but not what it collides as. A shape Rapier
 * can't make (a hull of a zero-size box) is a box instead.
 */
function fitShape(st: BodyState, pw: PhysicsWorld, obj: THREE.Object3D, shape: Shape): string | null {
  const R = pw.R
  const make = (s: Shape) => {
    const fit = fitCollider(R, obj, s)
    const collider = pw.world.createCollider(
      fit.desc
        .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(0)
        // What it gets against the floor (friction 1, no bounce) is its own; two bodies grip as the
        // slipperier and bounce as the bouncier.
        .setFrictionCombineRule(R.CoefficientCombineRule.Min)
        .setRestitutionCombineRule(R.CoefficientCombineRule.Max),
      st.body!,
    )
    return { collider, note: fit.note }
  }
  let made: { collider: RAPIER.Collider; note: string | null }
  if (shape === 'box') made = make('box')
  else
    try {
      made = make(shape)
    } catch {
      made = { collider: make('box').collider, note: `Couldn’t make a ${shape} of it: it is a box` }
    }
  const old = st.collider
  st.collider = made.collider
  if (old) {
    pw.world.removeCollider(old, true)
    swapCollider(pw, old.handle, made.collider.handle, st.contacts)
  } else pw.contacts.set(made.collider.handle, st.contacts)
  return made.note
}

const pickMoves = (v: string) => (MOVES.some((m) => m.value === v) ? v : 'dynamic')
const pickShape = (v: string): Shape => (SHAPES.some((s) => s.value === v) ? (v as Shape) : 'box')

const executor = (ctx: ExecutionContext) => {
  const st = bodies.getOrCreate(ctx.nodeId, create)
  const world = ctx.inputs.get('world') as PhysicsWorld | null | undefined
  const input = ctx.inputs.get('object')
  const obj = input instanceof THREE.Object3D ? input : null
  const pw = world && typeof world === 'object' && 'world' in world && world.alive ? world : null
  const out = new Map<string, unknown>([['object', obj]])
  // Read every frame, so a press made before there is a body is spent, not kept for later.
  const resetPressed = ctx.trig('reset')
  const pushPressed = ctx.trig('push')

  if (obj !== st.obj) {
    release(st)
    st.obj = obj
    st.start.p.set(0, 0, 0)
    st.start.q.identity()
    if (obj && finiteV(obj.position)) st.start.p.copy(obj.position)
    if (obj && finiteQ(obj.quaternion)) st.start.q.copy(obj.quaternion)
  }
  if (!obj || !pw) {
    if (st.body) release(st)
    const p = obj?.position
    out.set('x', p?.x ?? 0).set('y', p?.y ?? 0).set('z', p?.z ?? 0).set('speed', 0)
    out.set('hit', 0).set('touching', false).set('force', 0)
    out.set('status', !pw ? 'Wire a Physics World' : 'Wire an object')
    return out
  }

  // Where the nodes before it put the object, position and rotation apart: a primitive writes its
  // position every frame but never its rotation, so its rotation is the one it started with.
  // A NaN from upstream (a bad wire for a frame) is no place to start from: the last good one stays.
  if ((!st.written || !sameV(obj.position, st.written.p)) && finiteV(obj.position)) st.start.p.copy(obj.position)
  if ((!st.written || !sameQ(obj.quaternion, st.written.q)) && finiteQ(obj.quaternion)) st.start.q.copy(obj.quaternion)

  const R = pw.R
  const moves = pickMoves(ctx.str('moves', 'dynamic'))
  const dynamic = moves === 'dynamic'
  let shape = pickShape(ctx.str('shape', 'box'))
  const meshFalls = dynamic && shape === 'mesh'
  if (meshFalls) shape = 'hull'
  if (st.pw !== pw || moves !== st.key || !st.body) {
    release(st)
    obj.position.copy(st.start.p)
    obj.quaternion.copy(st.start.q)
    const desc = (dynamic ? R.RigidBodyDesc.dynamic() : moves === 'fixed' ? R.RigidBodyDesc.fixed() : R.RigidBodyDesc.kinematicPositionBased())
      .setTranslation(st.start.p.x, st.start.p.y, st.start.p.z)
      .setRotation(st.start.q)
    st.body = pw.world.createRigidBody(desc)
    st.pw = pw
    st.key = moves
  }
  const fitKey = `${shape}|${shapeKey(obj)}`
  if (fitKey !== st.shapeKey) {
    const note = fitShape(st, pw, obj, shape)
    st.note = meshFalls ? 'A falling body can’t be a Mesh: it uses its Hull' : note
    st.shapeKey = fitKey
    st.props = '' // a new collider: its mass, bounce and friction are set again
  }
  const body = st.body!
  const collider = st.collider!

  const mass = Math.max(0.001, ctx.num('mass', 1))
  const drag = Math.max(0, ctx.num('drag', 0))
  const spinDrag = Math.max(0, ctx.num('spinDrag', 0.05))
  const upright = ctx.bool('upright', false)
  const fast = ctx.bool('fast', false)
  const props = `${mass}|${ctx.num('bounce', 0.3)}|${ctx.num('friction', 0.5)}|${drag}|${spinDrag}|${upright}|${fast}`
  if (props !== st.props) {
    collider.setRestitution(Math.min(1, Math.max(0, ctx.num('bounce', 0.3))))
    collider.setFriction(Math.max(0, ctx.num('friction', 0.5)))
    if (dynamic) {
      collider.setMass(mass)
      body.setLinearDamping(drag)
      body.setAngularDamping(spinDrag)
      body.lockRotations(upright, true)
      if (upright) body.setAngvel({ x: 0, y: 0, z: 0 }, true)
      body.enableCcd(fast)
    }
    st.props = props
  }

  if (dynamic) {
    if (resetPressed) {
      body.setTranslation(st.start.p, true)
      body.setRotation(st.start.q, true)
      body.setLinvel({ x: 0, y: 0, z: 0 }, true)
      body.setAngvel({ x: 0, y: 0, z: 0 }, true)
    }
    if (pushPressed) {
      // A push adds this speed whatever the mass: an impulse of mass × speed.
      const m = body.mass()
      body.applyImpulse({ x: ctx.num('pushX', 0) * m, y: ctx.num('pushY', 5) * m, z: ctx.num('pushZ', 0) * m }, true)
    }
    const t = body.translation()
    const r = body.rotation()
    obj.position.set(t.x, t.y, t.z)
    obj.quaternion.set(r.x, r.y, r.z, r.w)
    st.written ??= { p: new THREE.Vector3(), q: new THREE.Quaternion() }
    st.written.p.copy(obj.position)
    st.written.q.copy(obj.quaternion)
  } else {
    // Stays or follows: where the object is put. A kinematic body moves there over the next step,
    // so it has a speed and shoves what it meets; a fixed one is placed.
    if (moves === 'kinematic') {
      body.setNextKinematicTranslation(st.start.p)
      body.setNextKinematicRotation(st.start.q)
    } else {
      const t = body.translation()
      const r = body.rotation()
      if (t.x !== st.start.p.x || t.y !== st.start.p.y || t.z !== st.start.p.z) body.setTranslation(st.start.p, true)
      if (r.x !== st.start.q.x || r.y !== st.start.q.y || r.z !== st.start.q.z || r.w !== st.start.q.w) body.setRotation(st.start.q, true)
    }
  }

  const t = body.translation()
  const v = body.linvel()
  out.set('x', t.x).set('y', t.y).set('z', t.z).set('speed', Math.hypot(v.x, v.y, v.z))
  // Hit is a trigger: two frames of 1 in a row would read as one press, so a contact starting the
  // frame after a hit waits a frame and is a hit of its own.
  let hit = 0
  if (st.hitLast) st.hitWaiting ||= st.contacts.started > 0
  else if (st.contacts.started > 0 || st.hitWaiting) {
    hit = 1
    st.hitWaiting = false
  }
  st.hitLast = hit === 1
  out.set('hit', hit)
  out.set('touching', st.contacts.with.size > 0)
  out.set('force', st.contacts.force)
  out.set('status', st.note ?? `${MOVES.find((m) => m.value === moves)!.label.split(' (')[0]}, ${shape}`)
  return out
}

export default defineNode({
  definition,
  executor,
  actions: { push: (nodeId) => press(nodeId, 'push'), reset: (nodeId) => press(nodeId, 'reset') },
})
