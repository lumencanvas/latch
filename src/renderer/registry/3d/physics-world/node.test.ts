/** Physics World against real Rapier: how it steps, its floor and gravity, Reset and Stop. */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import * as THREE from 'three'
import spec from '@latch/engine-ts/nodes/3d/physics-world'
import bodySpec from '@latch/engine-ts/nodes/3d/physics-body'
import { rapier, STEP, type PhysicsWorld } from '@latch/engine-ts/shared/3d/physics'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// The world and its bodies run here as separate nodes, each recorded as its own case, and a
// body's case alone has no world to replay against: native/flows/physics-*.latch run them together
// through the engine, and the grid's are what the native replay checks node by node.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

beforeAll(async () => {
  await rapier.load()
}, 30_000)
beforeEach(() => resetNodeState())

const G = 9.81

/** A frame of the world and one falling box; returns both nodes' outputs. */
async function frame(obj: THREE.Object3D, world: { controls?: Record<string, unknown>; inputs?: Record<string, unknown> } = {}, dt = STEP) {
  const w = await runNode(spec, { nodeId: 'w', controls: world.controls ?? {}, inputs: world.inputs ?? {}, deltaTime: dt })
  const b = await runNode(bodySpec, { nodeId: 'b', inputs: { world: w.get('world'), object: obj }, deltaTime: dt })
  return { w, b }
}

/** The body's vertical speed now (its node reports only the size of its speed). */
function vy(w: Map<string, unknown>): number {
  let v = 0
  ;(w.get('world') as PhysicsWorld).world.bodies.forEach((b) => (v = b.linvel().y))
  return v
}

const box = (y: number) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))
  m.position.y = y
  return m
}

describe('physics-world (Physics World)', () => {
  it('steps 1/60 s a frame, and at most four steps in a long frame', async () => {
    const obj = box(50)
    await frame(obj) // the body joins
    let o = await frame(obj)
    expect(vy(o.w)).toBeCloseTo(-G / 60, 5)
    o = await frame(obj, {}, 1) // a one-second stall
    expect(vy(o.w)).toBeCloseTo((-G / 60) * 5, 5)
    o = await frame(obj) // and the rest of the stall isn't made up after
    expect(vy(o.w)).toBeCloseTo((-G / 60) * 6, 5)
  })

  it('Speed 0 pauses; below 1 the steps get shorter, not rarer; above 1 there are more', async () => {
    const obj = box(50)
    await frame(obj, { controls: { speed: 0 } })
    let o = await frame(obj, { controls: { speed: 0 } })
    expect([vy(o.w), o.w.get('status')]).toEqual([0, '1 body, paused'])
    o = await frame(obj, { controls: { speed: 0.25 } })
    expect(vy(o.w)).toBeCloseTo(-G / 240, 5) // a quarter step, this very frame
    o = await frame(obj, { controls: { speed: 2 } })
    expect(vy(o.w)).toBeCloseTo(-G / 240 - (2 * G) / 60, 5)
  })

  it('gravity is wirable, and changing it wakes bodies asleep on the floor', async () => {
    const obj = box(0.5)
    for (let i = 0; i < 240; i++) await frame(obj) // lands and falls asleep
    let asleep = false
    const w = (await frame(obj)).w
    ;(w.get('world') as PhysicsWorld).world.bodies.forEach((b) => (asleep = b.isSleeping()))
    expect(asleep).toBe(true)
    let o = await frame(obj, { inputs: { gravityY: 5 } })
    for (let i = 0; i < 30; i++) o = await frame(obj, { inputs: { gravityY: 5 } })
    expect(o.b.get('y') as number).toBeGreaterThan(1)
  })

  it('the floor is at Floor Y, moves with it, and can be turned off', async () => {
    const obj = box(5)
    let o = await frame(obj, { controls: { floorY: 2 } })
    for (let i = 0; i < 150; i++) o = await frame(obj, { controls: { floorY: 2 } })
    expect(o.b.get('y')).toBeCloseTo(2.5, 1)
    for (let i = 0; i < 90; i++) o = await frame(obj, { controls: { floorY: 1 } })
    expect(o.b.get('y')).toBeCloseTo(1.5, 1)
    for (let i = 0; i < 60; i++) o = await frame(obj, { controls: { floor: false } })
    expect(o.b.get('y') as number).toBeLessThan(-2)
  })

  it('Reset and Stop free the world; Reset makes a new one', async () => {
    const obj = box(3)
    const first = (await frame(obj)).w.get('world') as PhysicsWorld
    const o = await frame(obj, { inputs: { reset: 1 } })
    const second = o.w.get('world') as PhysicsWorld
    expect([first.alive, second.alive, second === first]).toEqual([false, true, false])
    spec.actions!.reset('w') // its button
    const third = (await frame(obj)).w.get('world') as PhysicsWorld
    expect([third === second, second.alive, third.alive]).toEqual([false, false, true])
    resetNodeState() // Stop
    expect(third.alive).toBe(false)
  })
})
