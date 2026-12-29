/**
 * Physics Body against real Rapier (its WebAssembly runs in Node): what falls, lands, bounces,
 * slides, follows and starts again, and how the body tells its own writes from the nodes before it.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import * as THREE from 'three'
import worldSpec from '@latch/engine-ts/nodes/3d/physics-world'
import spec from '@latch/engine-ts/nodes/3d/physics-body'
import { rapier, STEP, type PhysicsWorld } from '@latch/engine-ts/shared/3d/physics'

const R = () => rapier.get()!
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// The world and its bodies run here as separate nodes, each recorded as its own case, and a
// body's case alone has no world to replay against: native/flows/physics-*.latch run them together
// through the engine, and the grid's are what the native replay checks node by node.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

beforeAll(async () => {
  await rapier.load()
}, 30_000)
beforeEach(() => resetNodeState())

interface Body {
  id: string
  obj: THREE.Object3D | null
  controls?: Record<string, unknown>
  inputs?: Record<string, unknown>
  /** Runs before the body each frame, as the nodes before it would (a primitive writing its position). */
  before?: (obj: THREE.Object3D) => void
}

let worldControls: Record<string, unknown> = {}
let worldInputs: Record<string, unknown> = {}

/** One frame: the world steps, then each body runs. Returns each body's outputs by id. */
async function frame(bodies: Body[], dt = STEP) {
  const w = await runNode(worldSpec, { nodeId: 'w', controls: worldControls, inputs: worldInputs, deltaTime: dt })
  const out: Record<string, Map<string, unknown>> = { world: w }
  for (const b of bodies) {
    if (b.obj && b.before) b.before(b.obj)
    out[b.id] = await runNode(spec, {
      nodeId: b.id,
      controls: b.controls ?? {},
      inputs: { world: w.get('world'), object: b.obj, ...b.inputs },
      deltaTime: dt,
    })
  }
  return out
}

async function frames(n: number, bodies: Body[], each?: (o: Awaited<ReturnType<typeof frame>>, i: number) => void) {
  let last: Awaited<ReturnType<typeof frame>> | null = null
  for (let i = 0; i < n; i++) {
    last = await frame(bodies)
    each?.(last, i)
  }
  return last!
}

const box = (y: number, size = 1) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(size, size, size))
  m.position.set(0, y, 0)
  return m
}
const ball = (y: number, r = 0.5) => {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16))
  m.position.set(0, y, 0)
  return m
}

beforeEach(() => {
  worldControls = {}
  worldInputs = {}
})

describe('physics-body (Physics Body)', () => {
  it('a box falls, lands on the floor and rests on it; the object is moved, Hit fires once', async () => {
    const b: Body = { id: 'b', obj: box(3) }
    let hits = 0
    let firstHitForce = 0
    const last = await frames(150, [b], (o) => {
      if (o.b.get('hit') === 1) {
        hits++
        if (!firstHitForce) firstHitForce = o.b.get('force') as number
      }
    })
    expect(b.obj!.position.y).toBeCloseTo(0.5, 1)
    expect(last.b.get('y')).toBeCloseTo(0.5, 1)
    expect(last.b.get('touching')).toBe(true)
    expect(last.b.get('speed') as number).toBeLessThan(0.05)
    expect(hits).toBeGreaterThanOrEqual(1)
    expect(firstHitForce).toBeGreaterThan(0)
    expect(last.world.get('bodies')).toBe(1)
  })

  it('a ball with Bounce 1 bounces back almost as high off the floor; with Bounce 0 it lands dead', async () => {
    const peakAfterLanding = async (bounce: number, id: string) => {
      resetNodeState()
      const b: Body = { id, obj: ball(3), controls: { shape: 'ball', bounce } }
      let landed = false
      let peak = 0
      await frames(200, [b], (o) => {
        if (o[id].get('hit') === 1) landed = true
        else if (landed) peak = Math.max(peak, o[id].get('y') as number)
      })
      return peak
    }
    // Dropped from 3 with radius 0.5: 2.5 m of fall. Averaged with the floor's 0, Bounce 1 would come back a quarter as high.
    expect(await peakAfterLanding(1, 'bouncy')).toBeGreaterThan(0.5 + 2.5 * 0.8)
    expect(await peakAfterLanding(0, 'dead')).toBeLessThan(0.6)
  })

  it('with Friction 0 a pushed box slides on; with Friction 1 it stops', async () => {
    const slide = async (friction: number) => {
      resetNodeState()
      const b: Body = { id: 's', obj: box(0.5), controls: { friction, pushX: 4, pushY: 0 }, inputs: { push: 0 } }
      await frames(20, [b]) // settle
      b.inputs = { push: 1 }
      await frame([b])
      b.inputs = { push: 0 }
      const last = await frames(90, [b])
      return { x: last.s.get('x') as number, speed: last.s.get('speed') as number }
    }
    const ice = await slide(0)
    expect(ice.speed).toBeGreaterThan(3.5)
    expect(ice.x).toBeGreaterThan(5)
    const grip = await slide(1)
    expect(grip.speed).toBeLessThan(0.05)
    expect(grip.x).toBeLessThan(2)
  })

  it('Drag slows it through the air; Spin Drag brings a rolling ball to rest without slowing its fall', async () => {
    worldControls = { gravityY: 0, floor: false }
    const flying = async (controls: Record<string, unknown>) => {
      resetNodeState()
      const b: Body = { id: 'f', obj: box(0), controls: { pushX: 3, pushY: 0, ...controls }, inputs: { push: 0 } }
      await frames(2, [b])
      b.inputs = { push: 1 }
      return (await frames(61, [b])).f.get('speed') as number
    }
    expect(await flying({ drag: 1 })).toBeGreaterThan(0.9)
    expect(await flying({ drag: 1 })).toBeLessThan(1.3) // about 3/e after a second
    expect(await flying({ spinDrag: 5 })).toBeCloseTo(3, 3)

    worldControls = {}
    const rolling = async (spinDrag: number) => {
      resetNodeState()
      const b: Body = { id: 'r', obj: ball(0.5), controls: { shape: 'ball', spinDrag, pushX: 4, pushY: 0 }, inputs: { push: 0 } }
      await frames(10, [b])
      b.inputs = { push: 1 }
      return (await frames(180, [b])).r.get('speed') as number
    }
    expect(await rolling(0)).toBeGreaterThan(2)
    expect(await rolling(4)).toBeLessThan(0.5)
    // About 500 steps of the world: past the default 5 s on a busy machine running every file.
  }, 20_000)

  it('Push adds Push X/Y/Z m/s whatever the mass', async () => {
    worldControls = { gravityY: 0, floor: false }
    const light: Body = { id: 'light', obj: box(5), controls: { mass: 1, pushX: 0, pushY: 3, pushZ: 0 }, inputs: { push: 0 } }
    const heavy: Body = { id: 'heavy', obj: box(5), controls: { mass: 50, pushX: 0, pushY: 3, pushZ: 0 }, inputs: { push: 0 } }
    heavy.obj!.position.x = 10
    await frames(2, [light, heavy]) // its mass is the world's after a step
    light.inputs = heavy.inputs = { push: 1 }
    await frame([light, heavy])
    const o = await frame([light, heavy])
    expect(o.light.get('speed')).toBeCloseTo(3, 3)
    expect(o.heavy.get('speed')).toBeCloseTo(3, 3)
  })

  it('a body that Stays is a wall: it never moves, and a falling box rests on it', async () => {
    worldControls = { floor: false }
    const table: Body = { id: 'table', obj: box(0, 2), controls: { moves: 'fixed' } }
    const cube: Body = { id: 'cube', obj: box(4) }
    const last = await frames(150, [table, cube])
    expect(table.obj!.position.y).toBe(0)
    expect(last.table.get('y')).toBe(0)
    expect(last.cube.get('y')).toBeCloseTo(1.5, 1) // the table's top is at 1, the cube's half is 0.5
    expect([last.cube.get('touching'), last.table.get('touching')]).toEqual([true, true])
  })

  it('a body that Follows its position goes where the object is put and shoves a ball out of the way', async () => {
    worldControls = { gravityY: 0, floor: false }
    let x = -3
    const paddle: Body = { id: 'paddle', obj: box(0), controls: { moves: 'kinematic' }, before: (o) => o.position.set(x, 0, 0) }
    const target: Body = { id: 'target', obj: ball(0), controls: { shape: 'ball' } }
    target.obj!.position.x = 0
    let last = await frame([paddle, target])
    for (let i = 0; i < 60; i++) {
      x = Math.min(0.5, x + 0.1)
      last = await frame([paddle, target])
    }
    expect(paddle.obj!.position.x).toBe(0.5) // the object stays where it was put
    expect(last.paddle.get('x')).toBeCloseTo(0.5, 3)
    expect(last.target.get('x') as number).toBeGreaterThan(1)
    expect(last.target.get('speed') as number).toBeGreaterThan(0.5)
  })

  it('a body that Stays follows its object when it is moved', async () => {
    worldControls = { floor: false }
    let y = 0
    const wall: Body = { id: 'wall', obj: box(0), controls: { moves: 'fixed' }, before: (o) => o.position.set(0, y, 0) }
    await frame([wall])
    y = 2
    await frame([wall])
    const o = await frame([wall])
    expect(o.wall.get('y')).toBe(2)
  })

  it('Reset, its own or the world’s, starts it again where its object was put; Stop puts the object back', async () => {
    const b: Body = { id: 'b', obj: box(3), inputs: { reset: 0 } }
    await frames(60, [b])
    expect(b.obj!.position.y).toBeLessThan(1)
    b.inputs = { reset: 1 }
    let o = await frame([b])
    b.inputs = { reset: 0 }
    expect(o.b.get('y')).toBeCloseTo(3, 5)
    expect(b.obj!.position.y).toBeCloseTo(3, 5)

    await frames(60, [b])
    worldInputs = { reset: 1 }
    o = await frame([b])
    worldInputs = { reset: 0 }
    expect(o.b.get('y')).toBe(3)
    expect((await frame([b])).world.get('bodies')).toBe(1) // it has joined the new world

    await frames(60, [b])
    resetNodeState() // Stop
    expect(b.obj!.position.y).toBe(3)
  })

  it('starts from where the nodes before it put the object, position and rotation apart', async () => {
    // A primitive writes its position every frame but never its rotation.
    let y = 2
    const tilted = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 0, 0.4))
    const obj = box(0)
    obj.quaternion.copy(tilted)
    const b: Body = { id: 'b', obj, inputs: { reset: 0 }, before: (o) => o.position.set(0, y, 0) }
    await frames(90, [b]) // it lands and tips over
    expect(obj.quaternion.angleTo(tilted)).toBeGreaterThan(0.1)
    y = 4 // moved before it, while it lies on the floor: it doesn't jump there
    let o = await frame([b])
    expect(o.b.get('y') as number).toBeLessThan(1)
    b.inputs = { reset: 1 }
    o = await frame([b])
    expect(o.b.get('y')).toBeCloseTo(4, 5)
    expect(obj.quaternion.angleTo(tilted)).toBeLessThan(1e-4)
  })

  it('fits Box to the object’s bounds, its scale and an off-centre geometry included', async () => {
    const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0) // its origin at its bottom
    const obj = new THREE.Mesh(geo)
    obj.scale.set(2, 3, 2)
    obj.position.set(0, 2, 0)
    const last = await frames(150, [{ id: 'b', obj }])
    expect(last.b.get('y')).toBeCloseTo(0, 1) // origin on the floor
  })

  it('a Ball rolls down a ramp that Stays; a Box with Friction slides less far', async () => {
    worldControls = { floor: true }
    const ramp = box(1, 1)
    ramp.scale.set(10, 0.2, 4)
    ramp.rotation.z = -0.35
    const roll = async (shape: string) => {
      resetNodeState()
      const thing = shape === 'ball' ? ball(3) : box(3, 0.8)
      thing.position.x = -2
      const last = await frames(120, [
        { id: 'ramp', obj: ramp, controls: { moves: 'fixed' } },
        { id: 'thing', obj: thing, controls: { shape, friction: 1 } },
      ])
      return last.thing.get('x') as number
    }
    expect(await roll('ball')).toBeGreaterThan((await roll('box')) + 1)
  })

  it('a falling Mesh uses its Hull, and says so', async () => {
    const shapes = (o: Awaited<ReturnType<typeof frame>>) => {
      const types: number[] = []
      ;(o.world.get('world') as PhysicsWorld).world.forEachCollider((c) => void (c.parent() && types.push(c.shapeType())))
      return types
    }
    let o = await frame([{ id: 'b', obj: ball(2), controls: { shape: 'mesh' } }])
    expect(o.b.get('status')).toMatch(/can’t be a Mesh: it uses its Hull/)
    o = await frame([{ id: 'b', obj: ball(2), controls: { shape: 'mesh' } }])
    expect(shapes(o)).toEqual([R().ShapeType.ConvexPolyhedron])
    resetNodeState()
    await frame([{ id: 'f', obj: box(2), controls: { shape: 'mesh', moves: 'fixed' } }])
    o = await frame([{ id: 'f', obj: box(2), controls: { shape: 'mesh', moves: 'fixed' } }])
    expect([o.f.get('status'), shapes(o)]).toEqual(['Stays, mesh', [R().ShapeType.TriMesh]])
  })

  it('fits the collider again when its geometry or scale changes', async () => {
    worldControls = { floor: true }
    const obj = box(0.5)
    const b: Body = { id: 'b', obj }
    let last = await frames(60, [b])
    expect(last.b.get('y')).toBeCloseTo(0.5, 1)
    obj.geometry = new THREE.BoxGeometry(3, 3, 3)
    b.inputs = { reset: 1 }
    last = await frames(90, [b])
    expect(last.b.get('y')).toBeCloseTo(1.5, 1)
    obj.scale.setScalar(0.5)
    last = await frames(90, [b])
    expect(last.b.get('y')).toBeCloseTo(0.75, 1)
  })

  it('an animated model falls: its moving parts don’t make its body anew', async () => {
    const model = new THREE.Group()
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1, 0.2))
    model.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)), arm)
    model.position.y = 5
    let t = 0
    const last = await frames(30, [{ id: 'm', obj: model, before: () => arm.position.set(0.6, Math.sin((t += 0.2)), 0) }])
    expect(last.m.get('y') as number).toBeLessThan(4)
  })

  it('an object whose scale changes every frame still falls, and a refit isn’t a new hit', async () => {
    worldControls = { floor: false }
    const obj = box(4)
    let frame = 0
    let tableHits = 0
    let boxHits = 0
    const table: Body = { id: 'table', obj: box(-3, 8), controls: { moves: 'fixed' } } // its top at 1
    // Pulsing with the music while it falls; then growing slowly, so it stays on the table.
    const pulsing: Body = {
      id: 'p',
      obj,
      before: (o) => o.scale.setScalar(++frame < 100 ? 1 + 0.1 * Math.sin(frame * 0.3) : o.scale.x + 0.002),
    }
    // The table runs after the refit each frame, so it sees the contact carried over to the new collider.
    const last = await frames(180, [pulsing, table], (o, i) => {
      if (i > 110) {
        tableHits += o.table.get('hit') as number
        boxHits += o.p.get('hit') as number
        expect([o.p.get('touching'), o.table.get('touching')]).toEqual([true, true])
      }
    })
    expect(last.p.get('y') as number).toBeGreaterThan(1.5) // on the table (half its size above 1), not left at 4
    expect(last.p.get('y') as number).toBeLessThan(2)
    expect([boxHits, tableHits]).toEqual([0, 0]) // refitted every frame while resting there
  })

  it('a refit that leaves what it touched ends the contact; its mass, bounce and friction carry over', async () => {
    let shrink = false
    const small: Body = { id: 's', obj: box(0.5), before: (o) => shrink && o.scale.setScalar(0.2) }
    const heavy: Body = { id: 'h', obj: box(0.5), controls: { mass: 8 }, before: (o) => o.scale.setScalar(o.scale.x + 0.0005) }
    const light: Body = { id: 'l', obj: box(0.5), before: (o) => o.scale.setScalar(o.scale.x + 0.0005) }
    heavy.obj!.position.x = 3
    light.obj!.position.x = -3
    let o = await frames(60, [small, heavy, light])
    expect((o.h.get('force') as number) / (o.l.get('force') as number)).toBeGreaterThan(4) // 8 kg presses harder than 1
    expect(o.s.get('touching')).toBe(true)
    shrink = true // 0.2 m now, its middle 0.5 up: off the floor until it falls 0.4 m
    await frame([small, heavy, light])
    o = await frame([small, heavy, light])
    expect(o.s.get('touching')).toBe(false)
  })

  it('a shape Rapier can’t make is a box, once, not a new body every frame', async () => {
    // A line (two points) has no triangles to be a Mesh of; a zero-size box no hull.
    const line = new THREE.BufferGeometry()
    line.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0], 3))
    for (const [controls, geometry] of [
      [{ shape: 'hull' }, new THREE.BoxGeometry(0, 0, 0)],
      [{ shape: 'mesh', moves: 'fixed' }, line],
      [{ shape: 'mesh' }, new THREE.BoxGeometry(0, 0, 0)],
    ] as const) {
      resetNodeState()
      const flat = new THREE.Mesh(geometry)
      flat.position.y = 2
      let last = await frame([{ id: 'z', obj: flat, controls }])
      for (let i = 0; i < 30; i++) last = await frame([{ id: 'z', obj: flat, controls }])
      expect(last.world.get('bodies')).toBe(1)
      expect(last.z.get('status')).toMatch(/Couldn’t make a (hull|mesh) of it: it is a box|it uses its Hull/)
    }
  })

  it('a Push or Reset pressed before there is a body is spent, not used when it comes', async () => {
    worldControls = { gravityY: 0, floor: false }
    const obj = box(2)
    await runNode(spec, { nodeId: 'early', inputs: { object: obj, push: 1 }, controls: { pushX: 3, pushY: 0 } })
    spec.actions!.push('early')
    await runNode(spec, { nodeId: 'early', inputs: { object: obj, push: 1 }, controls: { pushX: 3, pushY: 0 } })
    const b: Body = { id: 'early', obj, controls: { pushX: 3, pushY: 0 }, inputs: { push: 1 } }
    await frame([b])
    const o = await frame([b])
    expect(o.early.get('speed')).toBe(0)
  })

  it('a NaN position isn’t where it starts again', async () => {
    const obj = box(3)
    const b: Body = { id: 'n', obj, inputs: { reset: 0 } }
    await frames(5, [b])
    obj.position.set(NaN, NaN, NaN) // written once by something upstream, then never again
    await frames(30, [b])
    b.inputs = { reset: 1 }
    const o = await frame([b])
    expect(o.n.get('y')).toBeCloseTo(3, 5)
    expect(obj.position.y).toBeCloseTo(3, 5)
  })

  it('a contact starting the frame after a hit is a hit of its own, a frame later', async () => {
    worldControls = { gravityY: 0, floor: false }
    const b: Body = { id: 'h', obj: box(0) }
    const hits: number[] = []
    for (let i = 0; i < 5; i++) {
      const w = await runNode(worldSpec, { nodeId: 'w', controls: worldControls })
      // two contacts starting on frames 1 and 2, as a bounce then a knock
      if (i === 1 || i === 2) for (const c of (w.get('world') as PhysicsWorld).contacts.values()) c.started = 1
      const o = await runNode(spec, { nodeId: 'h', inputs: { world: w.get('world'), object: b.obj } })
      hits.push(o.get('hit') as number)
    }
    expect(hits).toEqual([0, 1, 0, 1, 0])
  })

  it('Upright never tips; without it a box pushed off-centre spins', async () => {
    worldControls = { gravityY: 0, floor: false }
    const spun = async (upright: boolean) => {
      resetNodeState()
      const obj = box(0)
      const wall = box(0)
      wall.position.set(2, 0.4, 0)
      const b: Body = { id: 'b', obj, controls: { upright, pushX: 5, pushY: 0 }, inputs: { push: 1 } }
      await frames(60, [b, { id: 'wall', obj: wall, controls: { moves: 'fixed' } }])
      return obj.quaternion.angleTo(new THREE.Quaternion())
    }
    expect(await spun(false)).toBeGreaterThan(0.05)
    expect(await spun(true)).toBeLessThan(1e-6)
  })

  it('Fast keeps a quick small ball from passing through a thin body that moves', async () => {
    // (Rapier already stops it at a wall that stays.)
    worldControls = { gravityY: 0, floor: false }
    const through = async (fast: boolean) => {
      resetNodeState()
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.02, 4, 4))
      plate.position.set(3, 0, 0)
      const bullet = ball(0, 0.05)
      const b: Body = { id: 'bullet', obj: bullet, controls: { shape: 'ball', fast, pushX: 200, pushY: 0 }, inputs: { push: 1 } }
      const last = await frames(30, [{ id: 'plate', obj: plate }, b])
      return (last.bullet.get('x') as number) > (last.plate.get('x') as number) // on the far side of it
    }
    expect(await through(false)).toBe(true)
    expect(await through(true)).toBe(false)
  })

  it('a body taken away leaves the world, and what it touched stops touching it', async () => {
    worldControls = { floor: false }
    const table: Body = { id: 'table', obj: box(0, 2), controls: { moves: 'fixed' } }
    const cube: Body = { id: 'cube', obj: box(1.5) }
    let last = await frames(30, [table, cube])
    expect(last.table.get('touching')).toBe(true)
    worldControls = { floor: false, speed: 0 } // paused: no step tells the world it went
    cube.obj = null // its object unwired
    await frame([table, cube])
    last = await frame([table, cube])
    expect(last.world.get('bodies')).toBe(1)
    expect(last.table.get('touching')).toBe(false)
  })

  it('its Push and Reset buttons push it and start it again', async () => {
    worldControls = { gravityY: 0, floor: false }
    const b: Body = { id: 'b', obj: box(2), controls: { pushX: 2, pushY: 0 } }
    await frame([b])
    spec.actions!.push('b')
    let o = await frame([b])
    expect(o.b.get('speed')).toBeCloseTo(2, 5)
    await frames(30, [b])
    spec.actions!.reset('b')
    o = await frame([b])
    expect([o.b.get('x'), o.b.get('speed')]).toEqual([0, 0])
  })

  it('without a world it passes its object through and says what to wire', async () => {
    const obj = box(2)
    const o = await runNode(spec, { nodeId: 'lone', inputs: { object: obj } })
    expect([o.get('object'), o.get('y'), o.get('status')]).toEqual([obj, 2, 'Wire a Physics World'])
  })
})
