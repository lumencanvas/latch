/**
 * Physics (roadmap 5.11; docs/agents/plans/PHYSICS_5.11_2026-12-06.md): the Rapier world a Physics
 * World node steps and its Physics Body nodes join, wired World → Body through a `physics` port.
 * Both nodes use this module; neither imports the other.
 *
 * The world steps when its node runs, before its bodies (they are downstream of it), so a body
 * reads this frame's step and its object is drawn where the step left it.
 */
import type * as RAPIER from '@dimforge/rapier3d-compat'
import { THREE } from '@/services/visual/ThreeRenderer'
import { lazyModule } from '@/engine/lazyModule'

export type Rapier = (typeof RAPIER)['default']

/** Rapier, with its WebAssembly inlined (4 MB): loads with the first physics node. */
export const rapier = lazyModule<Rapier>('the physics engine (Rapier)', async () => {
  const m = (await import('@dimforge/rapier3d-compat')).default
  await m.init()
  return m
})

/** What one body's collider touched, gathered by the world's steps for the body's node. */
export interface Contacts {
  /** Contacts that started this frame. */
  started: number
  /** The colliders it touches now. */
  with: Set<number>
  /** The largest contact force on it this frame (newtons; 0 when not touching). */
  force: number
  /**
   * Contacts carried over when a collider was made anew (its shape refitted), until a step says
   * whether they go on: the new collider's contacts start again, and they aren't new hits.
   */
  pending?: Set<number>
}

export interface PhysicsWorld {
  readonly R: Rapier
  readonly world: RAPIER.World
  /** False once freed (Stop, Reset, its node deleted): a body made in it makes itself again in the next. */
  alive: boolean
  /** Collider handle → its body's contacts. */
  readonly contacts: Map<number, Contacts>
  /** Simulated time not yet stepped (s). */
  acc: number
}

/** One step's length (s) at Speed 1. */
export const STEP = 1 / 60
/** Steps one frame may take, so a stalled tab doesn't run the world ahead in one go. */
export const MAX_STEPS = 4

export function newContacts(): Contacts {
  return { started: 0, with: new Set(), force: 0 }
}

/**
 * Step `pw` by a frame of `dt` seconds at `speed`. Below Speed 1 the steps get shorter rather than
 * rarer, so slow motion stays smooth; above it there are more of them, up to MAX_STEPS a frame.
 * Gathers each body's contacts for the frame. Returns the steps taken.
 */
export function stepWorld(pw: PhysicsWorld, queue: RAPIER.EventQueue, dt: number, speed: number): number {
  for (const c of pw.contacts.values()) {
    c.started = 0
    c.force = 0
  }
  if (!(speed > 0) || !(dt > 0)) return 0
  const h = STEP * Math.min(1, speed)
  pw.world.timestep = h
  pw.acc = Math.min(pw.acc + dt * speed, h * MAX_STEPS)
  let n = 0
  while (pw.acc >= h * (1 - 1e-6) && n < MAX_STEPS) {
    pw.world.step(queue)
    pw.acc -= h
    n++
    queue.drainCollisionEvents((a, b, started) => {
      touch(pw, a, b, started)
      touch(pw, b, a, started)
    })
    queue.drainContactForceEvents((e) => {
      const f = e.totalForceMagnitude()
      for (const h of [e.collider1(), e.collider2()]) {
        const c = pw.contacts.get(h)
        if (c && f > c.force) c.force = f
      }
    })
  }
  // A carried-over contact the step didn't start again has ended.
  if (n > 0)
    for (const c of pw.contacts.values()) {
      if (!c.pending) continue
      for (const h of c.pending) c.with.delete(h)
      c.pending = undefined
    }
  return n
}

function touch(pw: PhysicsWorld, self: number, other: number, started: boolean): void {
  const c = pw.contacts.get(self)
  if (!c) return
  if (started) {
    if (!c.pending?.delete(other)) c.started++
    c.with.add(other)
  } else c.with.delete(other)
}

/**
 * A body's collider was made anew (`oldHandle` → `newHandle`, its contacts `own`): what it touched,
 * and what touched it, carry over until the next step says whether they go on.
 */
export function swapCollider(pw: PhysicsWorld, oldHandle: number, newHandle: number, own: Contacts): void {
  pw.contacts.delete(oldHandle)
  own.pending = new Set(own.with)
  pw.contacts.set(newHandle, own)
  for (const c of pw.contacts.values()) {
    if (c === own || !c.with.delete(oldHandle)) continue
    c.with.add(newHandle)
    ;(c.pending ??= new Set()).add(newHandle)
  }
}

/** Forget a removed collider: its own contacts, and it in everyone else's. */
export function forgetCollider(pw: PhysicsWorld, handle: number): void {
  pw.contacts.delete(handle)
  for (const c of pw.contacts.values()) c.with.delete(handle)
}

// ---------------------------------------------------------------------------------------------
// Shapes fitted to an object
// ---------------------------------------------------------------------------------------------

/**
 * Every vertex of `obj`'s meshes in its own frame, scaled by its scale (a body moves the object by
 * its position and rotation, and the collider carries the scale). Null when it has none.
 */
export function objectVertices(obj: THREE.Object3D): { points: Float32Array; indices: Uint32Array } | null {
  const s = obj.scale
  if (!(Math.abs(s.x) > 1e-9 && Math.abs(s.y) > 1e-9 && Math.abs(s.z) > 1e-9)) return null
  obj.updateWorldMatrix(true, true)
  const toLocal = obj.matrixWorld.clone().invert()
  const scale = new THREE.Matrix4().makeScale(s.x, s.y, s.z)
  const m = new THREE.Matrix4()
  const v = new THREE.Vector3()
  const points: number[] = []
  const indices: number[] = []
  obj.traverse((o) => {
    const mesh = o as THREE.Mesh
    const pos = mesh.isMesh ? (mesh.geometry?.getAttribute('position') as THREE.BufferAttribute | undefined) : undefined
    if (!pos || pos.count === 0) return
    m.multiplyMatrices(toLocal, mesh.matrixWorld).premultiply(scale)
    const base = points.length / 3
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m)
      points.push(v.x, v.y, v.z)
    }
    const index = mesh.geometry.getIndex()
    if (index) for (let i = 0; i < index.count; i++) indices.push(base + index.getX(i))
    else for (let i = 0; i + 2 < pos.count; i += 3) indices.push(base + i, base + i + 1, base + i + 2)
  })
  return points.length ? { points: new Float32Array(points), indices: new Uint32Array(indices) } : null
}

export type Shape = 'box' | 'ball' | 'hull' | 'mesh'

/**
 * Ids of the geometries `obj` draws and its scale: when these change, its collider is fitted again.
 * Not its parts' places: an animated model moves them every frame, and its body would be made anew
 * each time (it never fell).
 */
export function shapeKey(obj: THREE.Object3D): string {
  const parts: string[] = [obj.uuid, obj.scale.toArray().join(',')]
  obj.traverse((o) => {
    const g = (o as THREE.Mesh).geometry
    if ((o as THREE.Mesh).isMesh && g) parts.push(g.uuid)
  })
  return parts.join('|')
}

/**
 * A collider fitted to `obj`. Box and Ball fit its bounds (a ball as wide as its widest side), Hull
 * its convex hull, Mesh its triangles. With nothing to fit (an empty group, a light) it is a 1 m
 * box, and `note` says so.
 */
export function fitCollider(R: Rapier, obj: THREE.Object3D, shape: Shape): { desc: RAPIER.ColliderDesc; note: string | null } {
  const v = objectVertices(obj)
  if (!v) return { desc: R.ColliderDesc.cuboid(0.5, 0.5, 0.5), note: 'Nothing to fit a shape to: it is a 1 m box' }
  if (shape === 'mesh') return { desc: R.ColliderDesc.trimesh(v.points, v.indices), note: null }
  // A hull of points with no volume (a zero-size box) fails only when the collider is made or given
  // it: the caller falls back to a box then.
  if (shape === 'hull') return { desc: R.ColliderDesc.convexHull(v.points)!, note: null }
  const box = new THREE.Box3()
  const p = new THREE.Vector3()
  for (let i = 0; i < v.points.length; i += 3) box.expandByPoint(p.set(v.points[i], v.points[i + 1], v.points[i + 2]))
  const c = box.getCenter(new THREE.Vector3())
  const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5).max(new THREE.Vector3(1e-3, 1e-3, 1e-3))
  const desc =
    shape === 'ball' ? R.ColliderDesc.ball(Math.max(half.x, half.y, half.z)) : R.ColliderDesc.cuboid(half.x, half.y, half.z)
  return { desc: desc.setTranslation(c.x, c.y, c.z), note: null }
}
