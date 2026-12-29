import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import type * as RAPIER from '@dimforge/rapier3d-compat'
import { rapier, stepWorld, type PhysicsWorld } from '../../shared/3d/physics'
import declaration from '@/registry/3d/physics-world/node'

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

export default defineNode({ ...declaration, executor })
