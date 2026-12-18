/**
 * The vector recorders' three.js objects (grid.test.ts, net.test.ts): what a `{ $grid3d: kind }`
 * sentinel on a 3D port stands for, made fresh once per case.
 */
import * as THREE from 'three'

/**
 * A fresh three.js object for a `GRID_3D` sentinel. A node's own sequences may name another of a
 * kind (`object3d:2`, made apart from `object3d`) and `group3d`: a Group holding a mesh and a
 * point light; and change the case's object before a frame (`{ $grid3d, set: { intensity: 2 } }`).
 */
export function grid3d(type: string): unknown {
  switch (type.split(':')[0]) {
    case 'object3d': {
      const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x4488ff }))
      m.position.set(0.5, 0, 0)
      return m
    }
    case 'scene3d': {
      const scene = new THREE.Scene()
      scene.background = new THREE.Color(0x202028)
      scene.add(grid3d('object3d') as THREE.Object3D, new THREE.AmbientLight(0xffffff, 0.4))
      return scene
    }
    case 'camera3d': {
      const c = new THREE.PerspectiveCamera(50, 1, 0.1, 100)
      c.position.set(0, 2, 5)
      c.lookAt(0, 0, 0)
      return c
    }
    case 'material3d':
      return new THREE.MeshStandardMaterial({ color: 0xff8800, roughness: 0.3 })
    case 'light3d': {
      const l = new THREE.PointLight(0xffffff, 1.5)
      l.position.set(2, 3, 1)
      return l
    }
    case 'group3d': {
      const g = new THREE.Group()
      g.position.set(0, 1, 0)
      g.add(grid3d('object3d') as THREE.Object3D, grid3d('light3d') as THREE.Object3D)
      return g
    }
  }
  throw new Error(`no grid object for ${type}`)
}

/** A case's objects: each sentinel's made on first use, and the same one after. */
export class Objects3d {
  private objects = new Map<string, unknown>()

  /**
   * `v` with its sentinels made (a list's each): `{ $grid3d: kind, set }` also changes the
   * object before the frame as an upstream node would (a vector or colour from [x, y, z]).
   */
  resolve(v: unknown): unknown {
    if (Array.isArray(v)) return v.map((x) => this.resolve(x))
    const t = (v as { $grid3d?: string } | null)?.$grid3d
    if (typeof t !== 'string') return v
    if (!this.objects.has(t)) this.objects.set(t, grid3d(t))
    const obj = this.objects.get(t) as Record<string, unknown>
    for (const [k, x] of Object.entries((v as { set?: Record<string, unknown> }).set ?? {})) {
      const now = obj[k] as { fromArray?: (a: unknown[]) => unknown } | undefined
      if (Array.isArray(x) && typeof now?.fromArray === 'function') now.fromArray(x)
      else obj[k] = x
    }
    return obj
  }
}
