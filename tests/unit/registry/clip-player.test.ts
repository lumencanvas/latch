/** Clip Player and model formats (parity plan 5.4, 5.5). */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as THREE from 'three'
import { makeContext } from '../_helpers/executionContext'

vi.mock('@/services/visual/ThreeRenderer', async () => ({ THREE: await import('three'), getThreeRenderer: () => ({}), peekThreeRenderer: () => null }))

import clipPlayer, { clipRigs } from '@latch/engine-ts/nodes/3d/clip-player'
import { pickClip } from '@latch/engine-ts/services/visual/animation'
import { TRIGGER } from '@/engine/trigger'
import { resetNodeState } from '../../helpers/testNode'

// It mocks the 3D renderer, so its runs aren't the app's: the vector grid's are what the native
// replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

function model() {
  const root = new THREE.Group()
  const box = new THREE.Object3D()
  box.name = 'box'
  root.add(box)
  root.animations = [
    new THREE.AnimationClip('move', 1, [new THREE.VectorKeyframeTrack('box.position', [0, 1], [0, 0, 0, 10, 0, 0])]),
    new THREE.AnimationClip('Rise', 1, [new THREE.VectorKeyframeTrack('box.position', [0, 1], [0, 0, 0, 0, 10, 0])]),
  ]
  return { root, box }
}
const step = (inputs: Record<string, unknown>, controls: Record<string, unknown> = {}, dt = 0.25) =>
  clipPlayer.executor(makeContext(inputs, controls, { nodeId: 'cp', deltaTime: dt })) as Map<string, unknown>

beforeEach(() => resetNodeState())

describe('Clip Player', () => {
  it('plays the first clip on start, in time, and passes the model on', () => {
    const { root, box } = model()
    step({ object: root }, {}, 0)
    step({ object: root })
    const out = step({ object: root })
    expect(box.position.x).toBeCloseTo(5)
    expect([out.get('object'), out.get('playing'), out.get('clipName'), out.get('clips')]).toEqual([root, true, 'move', ['move', 'Rise']])
    expect(out.get('time')).toBeCloseTo(0.5)
  })

  it('picks a clip by name (any case) or number; speed scales it', () => {
    const { root, box } = model()
    const c = { clip: 'rise', fade: 0, speed: 2 }
    step({ object: root }, c, 0)
    step({ object: root }, c)
    expect(box.position.y).toBeCloseTo(5) // 0.25 s at double speed
    expect(pickClip(root.animations, 1)?.name).toBe('Rise')
    expect(pickClip(root.animations, '0')?.name).toBe('move')
    expect(pickClip(root.animations, 'nope')?.name).toBe('move')
  })

  it("a clip that doesn't loop stops at its end and fires Done once; Stop stops; Play restarts", () => {
    const { root, box } = model()
    const c = { loop: false }
    step({ object: root }, c, 0)
    const done = [0.5, 0.5, 0.25, 0.25].map((dt) => step({ object: root }, c, dt).get('done'))
    expect(done.filter((d) => d === TRIGGER)).toHaveLength(1)
    expect(box.position.x).toBeCloseTo(10) // held at the end
    expect(step({ object: root }, c).get('playing')).toBe(false)
    step({ object: root, play: TRIGGER }, c, 0)
    expect(step({ object: root, play: 0 }, c).get('playing')).toBe(true)
    step({ object: root, stop: TRIGGER }, c)
    expect(step({ object: root, stop: 0 }, c).get('playing')).toBe(false)
  })

  it('says so for a model with no animations; deleting the node frees the mixer', () => {
    const plain = new THREE.Group()
    expect(String(step({ object: plain }).get('_error'))).toMatch(/no animations/)
    const { root } = model()
    step({ object: root })
    const mixer = clipRigs.get('cp')!.mixer
    const freed = vi.spyOn(mixer, 'uncacheRoot')
    resetNodeState()
    expect(freed).toHaveBeenCalledWith(root)
  })
})

describe('model formats', () => {
  it('reads the format from the end of the URL', async () => {
    const { modelFormatOf } = await import('@/services/visual/modelFormat')
    expect(['a.glb', 'b.GLTF?x=1', 'c.obj', 'd.fbx', 'e.usdz', 'f.usda', 'blob:abc', 'g.stl'].map(modelFormatOf)).toEqual(['gltf', 'gltf', 'obj', 'fbx', 'usd', 'usd', '', ''])
  })
})

describe('Clip Player review fixes', () => {
  beforeEach(() => resetNodeState())
  it("a finished one-shot doesn't blend into the next clip", () => {
    const { root, box } = model()
    const c = { loop: false, fade: 0 }
    step({ object: root }, c, 0)
    for (let i = 0; i < 6; i++) step({ object: root }, c, 0.25) // move plays out and holds at x 10
    expect(box.position.x).toBeCloseTo(10)
    step({ object: root }, { ...c, clip: 'Rise' }, 0)
    step({ object: root, play: TRIGGER }, { ...c, clip: 'Rise' }, 0)
    step({ object: root, play: 0 }, { ...c, clip: 'Rise' }, 0.5)
    expect(box.position.y).toBeCloseTo(5) // Rise alone, not averaged with the held move
  })
})

describe('the example model', () => {
  it('public/samples/clip-demo.gltf loads with three and has its three clips', async () => {
    const { readFileSync } = await import('node:fs')
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js')
    const json = readFileSync('public/samples/clip-demo.gltf', 'utf8')
    // Browsers fetch data: URLs; the test DOM doesn't, so decode the embedded buffer here.
    const realFetch = globalThis.fetch
    vi.stubGlobal('fetch', async (req: string | Request, init?: RequestInit) => {
      const url = typeof req === 'string' ? req : req.url
      if (!url.startsWith('data:')) return realFetch(req, init)
      const bytes = Buffer.from(url.split(',')[1], 'base64')
      return new Response(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
    })
    const gltf = await new Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>((res, rej) => new GLTFLoader().parse(json, '', res as never, rej))
    expect(gltf.animations.map((a) => a.name)).toEqual(['Bounce', 'Spin', 'Nod'])
    const hat = gltf.scene.getObjectByName('Hat')
    expect(hat).toBeDefined()
    gltf.scene.animations = gltf.animations
    // Clip Player plays it: Nod tips the hat.
    resetNodeState()
    step({ object: gltf.scene }, { clip: 'nod', fade: 0 }, 0)
    step({ object: gltf.scene }, { clip: 'nod', fade: 0 }, 0.3)
    expect(Math.abs(new THREE.Euler().setFromQuaternion(hat!.quaternion).x)).toBeGreaterThan(0.3)
    vi.unstubAllGlobals()
  })
})
