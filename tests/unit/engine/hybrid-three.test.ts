/**
 * 3D nodes in Rust and in TypeScript in one flow (engine/hybrid/host/three): each side's objects are
 * the other's too, as the same three.js objects, avatars among them. Needs the core built.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as THREE from 'three'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { runInTypeScript, type HybridEngine } from '@/engine/hybrid'
import { GfxHost } from '@/engine/hybrid/host/gfx'
import { useNodesStore } from '@/stores/nodes'
import { useRuntimeStore } from '@/stores/runtime'
import { getThreeRenderer } from '@/services/visual/ThreeRenderer'
import { avatarOf, liveAvatarCount } from '@/services/visual/avatars'
import { FakeThree } from '../../helpers/fakeThree'
import { untextured } from '../../helpers/glb'
import { coreBuilt, def, edge, hybridEngine, node } from '../../helpers/hybridFlow'

// three.js itself, its GPU faked: the TypeScript 3D nodes make a renderer with their first material.
const threes = vi.hoisted(() => ({ fake: undefined as unknown as FakeThree }))
vi.mock('three', async (importOriginal) => {
  const three = await importOriginal<typeof import('three')>()
  return { ...three, WebGLRenderer: function WebGLRenderer(params?: { canvas?: HTMLCanvasElement }) { return threes.fake.renderer(three, params) } }
})

const ROBOT = untextured(new Uint8Array(readFileSync(join(__dirname, '../../../public/samples/robot.glb'))))
const object3d = (id: string) => ({ id, type: 'object3d', label: id }) as const

describe.skipIf(!coreBuilt)('3D across the two languages', () => {
  let engine: HybridEngine
  let inTypeScript: string[] = []
  /** What the `see` node was given, by its id. */
  const seen = new Map<string, unknown>()

  beforeEach(async () => {
    seen.clear()
    threes.fake = new FakeThree(() => {})
    engine = await hybridEngine()
    const store = useNodesStore()
    store.register(def('custom:make', [], [object3d('object')]))
    store.register(def('custom:change', [object3d('object')], [object3d('object')]))
    store.register(def('custom:see', [{ id: 'it', type: 'any', label: 'It' }], []))
    engine.registerExecutor('custom:see', (ctx: ExecutionContext) => {
      seen.set(ctx.nodeId, ctx.inputs.get('it'))
      return new Map()
    })
  })

  afterEach(() => {
    engine.stop()
    engine.dispose()
    for (const t of inTypeScript) runInTypeScript(t, false)
    inTypeScript = []
    vi.restoreAllMocks()
  })

  function typeScript(...types: string[]): void {
    inTypeScript = types
    for (const t of types) runInTypeScript(t, true)
  }

  async function frames(n: number): Promise<void> {
    for (let i = 0; i < n; i++) await engine.executeFrame()
  }

  it("holds a TypeScript node's mesh, itself, in a Rust Scene 3D, as that node changes it", async () => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    engine.registerExecutor('custom:make', () => {
      mesh.position.x += 1
      return new Map([['object', mesh]])
    })
    engine.updateGraph([node('m', 'custom:make'), node('s', 'scene-3d'), node('v', 'custom:see')], [edge('m', 'object', 's', 'objects'), edge('s', 'scene', 'v', 'it')])
    await frames(3)
    const scene = seen.get('v') as THREE.Scene
    expect(scene).toBeInstanceOf(THREE.Scene)
    expect(scene.children).toContain(mesh)
    expect(mesh.position.x).toBe(3)
  })

  it('gives a TypeScript node a Rust Box as one mesh, whose changes hold for the Rust nodes after it', async () => {
    engine.registerExecutor('custom:change', (ctx: ExecutionContext) => {
      const box = ctx.inputs.get('object') as THREE.Mesh
      box.position.y = 5
      box.name = 'changed'
      return new Map([['object', box]])
    })
    engine.updateGraph(
      [node('b', 'box-3d'), node('c', 'custom:change'), node('s', 'scene-3d'), node('cam', 'camera-3d', { posY: 5, posZ: 4, targetY: 5 }), node('p', 'pick-3d'), node('v', 'custom:see')],
      [edge('b', 'object', 'c', 'object'), edge('c', 'object', 's', 'objects'), edge('s', 'scene', 'p', 'scene'), edge('cam', 'camera', 'p', 'camera'), edge('b', 'object', 'v', 'it')],
    )
    await frames(2)
    const box = seen.get('v') as THREE.Mesh
    expect(box.isMesh).toBe(true)
    await frames(2)
    expect(seen.get('v')).toBe(box)
    expect(engine.getOutputValue('p', 'hit')).toBe(true)
    expect(engine.getOutputValue('p', 'name')).toBe('changed')
  })

  it("plays a USD stage's clip on its joint, not on the prim of the same name before it", async () => {
    const [stage, prim, joint] = [new THREE.Group(), new THREE.Object3D(), new THREE.Bone()]
    prim.name = joint.name = 'Knee'
    stage.add(prim, joint)
    // As three.js's USDLoader leaves a stage of one skeleton.
    Object.assign(stage, { skeleton: new THREE.Skeleton([joint]) })
    stage.animations = [new THREE.AnimationClip('Bend', 1, [new THREE.VectorKeyframeTrack('Knee.position', [0, 1], [0, 1, 0, 0, 2, 0])])]
    engine.registerExecutor('custom:make', () => new Map([['object', stage]]))
    engine.updateGraph([node('m', 'custom:make'), node('c', 'clip-player'), node('v', 'custom:see')], [edge('m', 'object', 'c', 'object'), edge('c', 'object', 'v', 'it')])
    engine.start()
    await frames(3)
    expect(engine.usingCore).toBe(true)
    expect(joint.position.y).toBeGreaterThanOrEqual(1)
    expect(prim.position.y).toBe(0)
  })

  it('puts a Rust Box and a TypeScript Sphere in one scene, whichever language the scene is in', async () => {
    for (const types of [['sphere-3d'], ['sphere-3d', 'scene-3d'], ['scene-3d']]) {
      typeScript(...types)
      engine.updateGraph(
        [node('b', 'box-3d'), node('o', 'sphere-3d'), node('s', 'scene-3d'), node('v', 'custom:see')],
        [edge('b', 'object', 's', 'objects'), edge('o', 'object', 's', 'objects'), edge('s', 'scene', 'v', 'it')],
      )
      engine.start()
      await frames(3)
      expect(engine.usingCore).toBe(true)
      const kinds: string[] = []
      ;(seen.get('v') as THREE.Scene).traverse((o) => {
        if (o instanceof THREE.Mesh) kinds.push(o.geometry.type)
      })
      expect(kinds.sort(), types.join()).toEqual(['BoxGeometry', 'SphereGeometry'])
      engine.stop()
      for (const t of types) runInTypeScript(t, false)
    }
  })

  it('gives a Render 3D whose draw throws that error, and the core runs on', async () => {
    engine.updateGraph(
      [node('b', 'box-3d'), node('s', 'scene-3d'), node('c', 'camera-3d'), node('r', 'render-3d')],
      [edge('b', 'object', 's', 'objects'), edge('s', 'scene', 'r', 'scene'), edge('c', 'camera', 'r', 'camera')],
    )
    engine.start()
    await frames(1)
    vi.spyOn(getThreeRenderer(), 'renderToCanvas').mockImplementationOnce(() => { throw new TypeError('no weights') })
    await frames(1)
    expect(useRuntimeStore().errors.map((e) => [e.nodeId, e.message])).toEqual([['r', 'no weights']])
    expect(engine.usingCore).toBe(true)
    await frames(1)
    expect(useRuntimeStore().errors).toHaveLength(1)
    expect(engine.getOutputValue('r', 'texture')).toBeInstanceOf(THREE.Texture)
  })

  it('gives a node whose 2D drawing throws that error, and the core runs on', async () => {
    vi.spyOn(GfxHost.prototype, 'canvasDraw').mockImplementation(() => { throw new TypeError('no context') })
    engine.updateGraph([node('t', 'text-overlay'), node('n', 'constant', { value: 3 })], [])
    engine.start()
    await frames(2)
    expect(useRuntimeStore().errors[0]).toMatchObject({ nodeId: 't', message: 'no context' })
    expect(engine.usingCore).toBe(true)
    expect(engine.getOutputValue('n', 'value')).toBe(3)
  })

  /** The robot, moved and given a face by two nodes, `types` of the three run in TypeScript. */
  async function character(...types: string[]): Promise<THREE.Object3D> {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(ROBOT as BodyInit))
    typeScript(...types)
    engine.updateGraph(
      [node('a', 'avatar', { url: '/samples/robot.glb' }), node('l', 'look-at', { x: 2, y: 1.5, z: 1 }), node('p', 'avatar-presence'), node('v', 'custom:see')],
      [edge('a', 'object', 'p', 'object'), edge('p', 'object', 'l', 'object'), edge('l', 'object', 'v', 'it')],
    )
    engine.start()
    expect(engine.usingCore).toBe(true)
    await vi.waitFor(async () => {
      await engine.executeFrame()
      expect(engine.getOutputValue('a', 'ready'), String(engine.getOutputValue('a', 'status'))).toBe(true)
    }, { timeout: 20000, interval: 20 })
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 4))
      await engine.executeFrame()
    }
    return seen.get('v') as THREE.Object3D
  }

  it.each([
    ['all three in Rust', []],
    ['the avatar in TypeScript', ['avatar']],
    ['what moves it in TypeScript', ['avatar-presence', 'look-at']],
    ['one of those in TypeScript', ['look-at']],
  ])('moves one avatar with %s', async (_, types) => {
    const root = await character(...types)
    const bones = avatarOf(root)!.avatar.bones
    const turned = (b: keyof typeof bones) => bones[b]!.quaternion.angleTo(new THREE.Quaternion())
    expect(turned('head')).toBeGreaterThan(0.05) // Look At
    expect(turned('leftUpperArm')).toBeGreaterThan(0.5) // Alive: out of the T pose
    expect(liveAvatarCount()).toBe(1)
    engine.stop()
    expect(liveAvatarCount()).toBe(0)
  }, 30000)
})
