import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { press } from '@/engine/nodePresses'
import type * as RAPIER from '@dimforge/rapier3d-compat'
import { rapier, stepWorld, type PhysicsWorld } from '../physics'

/**
 * Physics World (5.11): a Rapier world, stepped each frame before the Physics Bodies wired to it.
 * Shared code (stepping, contacts, shapes) is in ../physics.ts.
 */
const definition: NodeDefinition = {
  id: 'physics-world',
  name: 'Physics World',
  version: '1.0.0',
  category: '3d',
  description: 'Gravity, a floor and time for Physics Body nodes: things fall, bounce, stack and collide',
  icon: 'orbit',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'gravityX', type: 'number', label: 'Gravity X' },
    { id: 'gravityY', type: 'number', label: 'Gravity Y' },
    { id: 'gravityZ', type: 'number', label: 'Gravity Z' },
    { id: 'speed', type: 'number', label: 'Speed' },
    { id: 'reset', type: 'trigger', label: 'Reset' },
  ],
  outputs: [
    { id: 'world', type: 'physics', label: 'World' },
    { id: 'bodies', type: 'number', label: 'Bodies' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    { id: 'gravityY', type: 'number', label: 'Gravity Y', default: -9.81, props: { min: -50, max: 50, step: 0.1 } },
    { id: 'gravityX', type: 'number', label: 'Gravity X', default: 0, props: { min: -50, max: 50, step: 0.1 } },
    { id: 'gravityZ', type: 'number', label: 'Gravity Z', default: 0, props: { min: -50, max: 50, step: 0.1 } },
    { id: 'speed', type: 'slider', label: 'Speed', default: 1, props: { min: 0, max: 4, step: 0.05 }, description: '1 is real time, 0 pauses, 0.25 is slow motion.' },
    { id: 'floor', type: 'toggle', label: 'Floor', default: true, description: 'An invisible ground at Floor Y that bodies land on. Add a Plane 3D to see it.' },
    { id: 'floorY', type: 'number', label: 'Floor Y', default: 0, props: { step: 0.1 }, when: { floor: true } },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'number', bind: 'gravityY', label: 'Gravity Y' }] },
      { widgets: [{ type: 'slider', bind: 'speed', label: 'Speed' }] },
      { widgets: [{ type: 'toggle', bind: 'floor', label: 'Floor' }] },
      { widgets: [{ type: 'button', bind: 'reset', label: 'Reset' }] },
      { surfaces: ['panel'], inline: true, widgets: [{ type: 'number', bind: 'gravityX', label: 'Gravity X' }, { type: 'number', bind: 'gravityZ', label: 'Gravity Z' }] },
      { surfaces: ['panel'], when: { floor: true }, widgets: [{ type: 'number', bind: 'floorY', label: 'Floor Y' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['physics', 'rapier', 'gravity', 'rigid body', 'simulation', 'fall', 'bounce', 'collision', 'world', 'game', '3d'],
  info: {
    overview:
      'Makes a physics world for Physics Body nodes: wire World into each Body, and the objects wired through them fall, bounce, stack and knock each other over. Gravity pulls down at 9.81 m/s² (one unit is a metre), and an invisible Floor at Floor Y catches them. Speed slows time down (0.25 is slow motion) or pauses it (0); Reset puts every body back where it started. Runs Rapier, which loads with the first physics node.',
    tips: [
      'Wire a phone’s tilt (Device Motion) into Gravity X and Z to tip the world.',
      'Gravity Y of 0 floats everything: push bodies around in space.',
      'Turn Floor off to let things fall forever, or build your own ground from a Box 3D with a Physics Body that Stays.',
      'Wire a key or a beat into Reset to drop everything again.',
    ],
    pairsWith: ['physics-body', 'scene-3d', 'plane-3d', 'box-3d', 'sphere-3d'],
  },
}

interface WorldState {
  pw: PhysicsWorld | null
  queue: RAPIER.EventQueue | null
  floor: RAPIER.Collider | null
  floorY: number
  gravity: string
}

/** Free a world: its bodies see it dead and make themselves again in the next one. */
function free(st: WorldState): void {
  if (st.pw) {
    st.pw.alive = false
    st.pw.world.free()
  }
  st.queue?.free()
  st.pw = null
  st.queue = null
  st.floor = null
}

const worlds = defineNodeState<WorldState>({ label: 'physics-world', dispose: free })

const FLOOR_HALF = 1000

const executor = (ctx: ExecutionContext) => {
  const st = worlds.getOrCreate(ctx.nodeId, () => ({ pw: null, queue: null, floor: null, floorY: 0, gravity: '' }))
  const out = new Map<string, unknown>()
  const R = rapier.get()
  if (!R) {
    const why = rapier.error()
    if (why) out.set('_error', why)
    out.set('world', null)
    out.set('bodies', 0)
    out.set('status', why ?? 'Loading physics…')
    return out
  }

  if (ctx.trig('reset')) free(st)
  if (!st.pw) {
    st.pw = { R, world: new R.World({ x: 0, y: -9.81, z: 0 }), alive: true, contacts: new Map(), acc: 0 }
    st.queue = new R.EventQueue(true)
    st.gravity = ''
  }
  const pw = st.pw
  const world = pw.world

  const gravity = { x: ctx.num('gravityX', 0), y: ctx.num('gravityY', -9.81), z: ctx.num('gravityZ', 0) }
  const gkey = `${gravity.x},${gravity.y},${gravity.z}`
  if (gkey !== st.gravity) {
    world.gravity = gravity
    // A body at rest sleeps, and gravity changing doesn't wake it.
    if (st.gravity) world.bodies.forEach((b) => b.wakeUp())
    st.gravity = gkey
  }

  // The floor: a wide fixed slab whose top is at Floor Y. Friction 1 and no bounce, so a body on it
  // gets its own (bodies combine friction by Min and bounce by Max).
  const floorY = ctx.num('floorY', 0)
  if (ctx.bool('floor', true)) {
    if (!st.floor) {
      st.floor = world.createCollider(R.ColliderDesc.cuboid(FLOOR_HALF, 0.5, FLOOR_HALF).setTranslation(0, floorY - 0.5, 0).setFriction(1).setRestitution(0))
      st.floorY = floorY
    } else if (floorY !== st.floorY) {
      st.floor.setTranslation({ x: 0, y: floorY - 0.5, z: 0 })
      st.floorY = floorY
      world.bodies.forEach((b) => b.wakeUp())
    }
  } else if (st.floor) {
    world.removeCollider(st.floor, true)
    st.floor = null
  }

  const speed = Math.max(0, ctx.num('speed', 1))
  stepWorld(pw, st.queue!, ctx.deltaTime, speed)

  const bodies = world.bodies.len()
  out.set('world', pw)
  out.set('bodies', bodies)
  out.set('status', `${bodies} ${bodies === 1 ? 'body' : 'bodies'}${speed === 0 ? ', paused' : ''}`)
  return out
}

export default defineNode({ definition, executor, actions: { reset: (nodeId) => press(nodeId, 'reset') } })
