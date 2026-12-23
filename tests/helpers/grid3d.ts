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
    case 'shapes3d':
      return shapes()
    case 'street3d':
      return street()
    case 'rig3d':
      return rig()
    case 'ortho3d': {
      const c = new THREE.OrthographicCamera(-6, 6, 6, -6, 0.1, 100)
      c.zoom = 1.2
      c.updateProjectionMatrix()
      c.position.set(0, 0, 12)
      c.lookAt(0, 0, 0)
      return c
    }
    case 'filmcam3d': {
      const c = new THREE.PerspectiveCamera(40, 1.5, 0.5, 60)
      c.zoom = 1.4
      c.filmOffset = 3
      c.updateProjectionMatrix()
      c.position.set(2, 4, 11)
      c.lookAt(0, 0, 0)
      return c
    }
  }
  throw new Error(`no grid object for ${type}`)
}

/**
 * `street3d`: a Scene as the holiday flows' Village script walks one (main-street.glb's names):
 * strings of bulbs sharing a material, a tree's, a window, a snowman turned by its quaternion (so
 * its Euler is three's from it), a train holding a carriage with a material per face, and a mesh
 * whose material has no emissive.
 */
function street(): THREE.Scene {
  const scene = new THREE.Scene()
  const named = (name: string) => new THREE.MeshStandardMaterial({ name, color: 0x332211 })
  const box = () => new THREE.BoxGeometry(1, 1, 1)
  const string = named('Lights_bulb0')
  const a = new THREE.Mesh(box(), string)
  a.name = 'string_a'
  const b = new THREE.Mesh(box(), string)
  b.name = 'string_b'
  b.position.set(1, 2, 0)
  const tree = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), named('Festival_tree_bulb2'))
  tree.name = 'tree'
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), named('sugar_glass.001'))
  const snowman = new THREE.Group()
  snowman.name = 'snowman_1'
  snowman.position.set(2, 0.5, -1)
  snowman.quaternion.setFromAxisAngle(new THREE.Vector3(0.3, 1, 0.2).normalize(), 0.7)
  snowman.add(new THREE.Mesh(new THREE.SphereGeometry(0.5, 8, 6), named('snow')))
  const train = new THREE.Object3D()
  train.name = 'train'
  const carriage = new THREE.Mesh(box(), [named('car_bulb1'), named('car_bulb3'), named('car')])
  carriage.name = 'carriage'
  train.add(carriage)
  const plain = new THREE.Mesh(box(), new THREE.MeshBasicMaterial())
  scene.add(a, b, tree, pane, snowman, train, plain)
  return scene
}

/** Where `shapes3d` puts each of its objects, by name (on z = 0, in view of a camera at z = 12). */
export const SHAPES_3D: Record<string, [number, number, number]> = {
  Box: [-4, 3, 0], Ball: [-2, 3, 0], Card: [0, 3, 0], Can: [2, 3, 0], Cone: [4, 3, 0],
  Ring: [-4, 0, 0], Vase: [-2, 0, 0], Gem: [0, 0, 0], Pyramid: [2, 0, 0], Inside: [4, 0, 0],
  Zigzag: [-4, -3, 0], Square: [-2, -3, 0], Dashes: [0, -3, 0], Dots: [2, -3, 0], Copies: [4, -3, 0],
  Moon: [0, -1.5, 1], Field: [-4, -5, 0], Dice: [0, 5, 0],
}

/**
 * `shapes3d`: a Scene with one of each geometry Pick 3D tests natively, each named, turned and
 * sized its own way: the generators' shapes (a plane two-sided, a box seen from inside),
 * a line, a loop, segments, points, three instanced copies, a group's child (Moon), a plane turned
 * flat as Heightfield 3D's is (Field), a box with a material per face (Dice); and what isn't
 * picked: a hidden plane in front of Gem, a `noPick` group's mesh in front of Pyramid, a grid helper.
 */
function shapes(): THREE.Scene {
  const scene = new THREE.Scene()
  const mat = (side: THREE.Side = THREE.FrontSide) => new THREE.MeshStandardMaterial({ side })
  const at = (o: THREE.Object3D, name: string) => {
    o.name = name
    o.position.set(...SHAPES_3D[name])
    scene.add(o)
    return o
  }
  at(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1, 2, 1, 3), mat()), 'Box').rotation.set(0.3, 0.5, 0)
  scene.getObjectByName('Box')!.scale.set(1, 1.5, 1)
  at(new THREE.Mesh(new THREE.SphereGeometry(0.7, 12, 8), mat()), 'Ball')
  at(new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.2, 2, 2), mat(THREE.DoubleSide)), 'Card').rotation.y = 0.6
  at(new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.6, 1.2, 10), mat()), 'Can')
  at(new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.2, 9), mat()), 'Cone').rotation.x = 0.4
  at(new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.2, 8, 20), mat()), 'Ring').rotation.x = 0.5
  const profile = [[0, -0.6], [0.5, -0.5], [0.3, 0.2], [0.45, 0.6]].map(([x, y]) => new THREE.Vector2(x, y))
  at(new THREE.Mesh(new THREE.LatheGeometry(profile, 10), mat(THREE.DoubleSide)), 'Vase')
  at(new THREE.Mesh(new THREE.OctahedronGeometry(0.7), mat()), 'Gem')
  at(new THREE.Mesh(new THREE.TetrahedronGeometry(0.8), mat()), 'Pyramid').rotation.set(0.2, 0.7, 0)
  at(new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 1.4), mat(THREE.BackSide)), 'Inside')
  const line = (pts: number[][]) => new THREE.BufferGeometry().setFromPoints(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)))
  const lineMat = new THREE.LineBasicMaterial()
  at(new THREE.Line(line([[-0.8, -0.6, 0], [-0.4, 0.6, 0.2], [0, -0.6, 0], [0.4, 0.6, -0.2], [0.8, -0.6, 0]]), lineMat), 'Zigzag')
  at(new THREE.LineLoop(line([[-0.6, -0.6, 0], [0.6, -0.6, 0], [0.6, 0.6, 0], [-0.6, 0.6, 0]]), lineMat), 'Square').rotation.z = 0.3
  at(new THREE.LineSegments(line([[-0.8, 0, 0], [-0.2, 0, 0], [0.2, -0.5, 0], [0.2, 0.5, 0.3]]), lineMat), 'Dashes')
  at(new THREE.Points(line([[0, 0, 0], [0.5, 0.5, 0], [-0.5, 0.5, 0.2], [0.5, -0.5, 0], [-0.5, -0.5, -0.2]]), new THREE.PointsMaterial()), 'Dots').scale.set(1.5, 1.5, 1.5)
  const copies = at(new THREE.InstancedMesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), mat(), 3), 'Copies') as THREE.InstancedMesh
  const m = new THREE.Matrix4()
  for (const [i, [x, y]] of [[-0.5, 0.4], [0.5, 0.4], [0, -0.5]].entries()) copies.setMatrixAt(i, m.makeTranslation(x, y, i * 0.2))
  const g = new THREE.Group()
  g.rotation.z = 0.3
  g.scale.setScalar(1.5)
  at(g, 'Moon').name = ''
  const moon = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 6), mat())
  moon.name = 'Moon'
  moon.position.set(0.4, 0, 0)
  g.add(moon)
  const field = at(new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1, 3, 2), mat()), 'Field')
  ;(field as THREE.Mesh).geometry.rotateX(-Math.PI / 2)
  field.rotation.x = 0.9
  at(new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 0.8), [0, 1, 2, 0, 1, 2].map((s) => mat(s as THREE.Side))), 'Dice').rotation.set(0.6, 0.6, 0)
  const hidden = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat())
  hidden.position.set(0, 0, 2)
  hidden.visible = false
  const veil = new THREE.Group()
  veil.userData.noPick = true
  const veiled = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat())
  veiled.position.set(2, 0, 1.5)
  veil.add(veiled)
  const grid = new THREE.GridHelper(4, 4)
  grid.position.set(0, -2, 0)
  grid.rotation.x = Math.PI / 2
  scene.add(hidden, veil, grid, new THREE.AmbientLight())
  return scene
}

/**
 * `rig3d`: a model with clips, as 3D Model loads one: a Group "Rig" holding a Mesh "Arm" and a
 * Group "Hat", its clips on the group and one on the hat (Clip Player gathers both). Wave turns and
 * lifts the arm (a quaternion and a vector, linear); Blink hides it (a flag), fades its material
 * (a number) and switches its colour (discrete); Grow scales the rig itself (`.scale`, smooth),
 * turns the hat the long way round (the slerp's flipped sign) and moves a node that isn't there;
 * Twist is additive; Nod, the hat's own, squashes it.
 */
function rig(): THREE.Group {
  const q = (axis: THREE.Vector3, angle: number) => new THREE.Quaternion().setFromAxisAngle(axis, angle).toArray()
  const Z = new THREE.Vector3(0, 0, 1)
  const Y = new THREE.Vector3(0, 1, 0)
  const g = new THREE.Group()
  g.name = 'Rig'
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1, 0.4), new THREE.MeshStandardMaterial({ color: 0xff0000, transparent: true }))
  arm.name = 'Arm'
  arm.position.set(1, 0, 0)
  const hat = new THREE.Group()
  hat.name = 'Hat'
  hat.position.set(0, 1, 0)
  g.add(arm, hat)
  g.animations = [
    new THREE.AnimationClip('Wave', -1, [
      new THREE.QuaternionKeyframeTrack('Arm.quaternion', [0, 0.5, 1], [...q(Z, 0), ...q(Z, 0.8), ...q(Z, 0)]),
      new THREE.VectorKeyframeTrack('Arm.position', [0, 1], [1, 0, 0, 1, 0.5, 0]),
    ]),
    new THREE.AnimationClip('Blink', -1, [
      new THREE.BooleanKeyframeTrack('Arm.visible', [0, 0.3], [true, false]),
      new THREE.NumberKeyframeTrack('Arm.material.opacity', [0, 0.6], [1, 0.2]),
      new THREE.ColorKeyframeTrack('Arm.material.color', [0, 0.3], [1, 0, 0, 0, 0, 1], THREE.InterpolateDiscrete),
    ]),
    new THREE.AnimationClip('Grow', -1, [
      new THREE.VectorKeyframeTrack('.scale', [0, 0.5, 1.5, 2], [1, 1, 1, 1.5, 1.2, 1.5, 0.8, 0.8, 0.8, 1, 1, 1], THREE.InterpolateSmooth),
      new THREE.QuaternionKeyframeTrack('Hat.quaternion', [0, 2], [...q(Y, 0), ...q(Y, 4)]),
      new THREE.VectorKeyframeTrack('Ghost.position', [0, 1], [0, 0, 0, 1, 1, 1]),
    ]),
    new THREE.AnimationClip('Twist', -1, [
      new THREE.QuaternionKeyframeTrack('Arm.quaternion', [0, 0.8], [...q(Y, 0), ...q(Y, 1)]),
      new THREE.VectorKeyframeTrack('Hat.position', [0, 0.8], [0, 0, 0, 0, 0.3, 0]),
    ], THREE.AdditiveAnimationBlendMode),
  ]
  hat.animations = [new THREE.AnimationClip('Nod', -1, [new THREE.VectorKeyframeTrack('Hat.scale', [0, 0.4], [1, 1, 1, 1.5, 0.5, 1.5])])]
  return g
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
