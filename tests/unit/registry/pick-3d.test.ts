import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as THREE from 'three'
import { makeContext } from '../_helpers/executionContext'

vi.mock('@/services/visual/ThreeRenderer', async () => ({ THREE: await import('three'), getThreeRenderer: () => ({}), peekThreeRenderer: () => null }))

import pick from '@latch/engine-ts/nodes/3d/pick-3d'
import { TRIGGER } from '@/engine/trigger'
import { resetNodeState } from '../../helpers/testNode'

// It mocks the 3D renderer, so its runs aren't the app's: the vector grid's are what the native
// replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

function world() {
  const scene = new THREE.Scene()
  const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
  box.name = 'Box'
  scene.add(box)
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100)
  camera.position.set(0, 0, 5)
  camera.lookAt(0, 0, 0)
  return { scene, camera, box }
}
const run = (inputs: Record<string, unknown>) => pick.executor(makeContext(inputs, {}, { nodeId: 'p' })) as Map<string, unknown>

beforeEach(() => resetNodeState())

describe('Pick 3D', () => {
  it('finds the object under the point, with where and which way it faces', () => {
    const { scene, camera, box } = world()
    const out = run({ scene, camera, x: 0.5, y: 0.5 })
    expect([out.get('hit'), out.get('object'), out.get('name')]).toEqual([true, box, 'Box'])
    const [px, py, pz] = out.get('point') as number[]
    expect([px, py, pz].map((v) => Math.round(v * 1000) / 1000)).toEqual([0, 0, 0.5]) // the front face
    expect(out.get('normal')).toEqual([0, 0, 1])
    expect(out.get('distance')).toBeCloseTo(4.5)
  })

  it('misses empty space; y counts from the bottom (Pointer\'s convention)', () => {
    const { scene, camera } = world()
    expect(run({ scene, camera, x: 0.05, y: 0.5 }).get('hit')).toBe(false)
    camera.position.set(0, 0.8, 5) // the box is now below the middle of the view
    camera.lookAt(0, 0.8, 0)
    expect(run({ scene, camera, x: 0.5, y: 0.35 }).get('hit')).toBe(true)
    expect(run({ scene, camera, x: 0.5, y: 0.65 }).get('hit')).toBe(false)
  })

  it('fires Changed moving onto, off and across objects; ignores hidden ones', () => {
    const { scene, camera, box } = world()
    expect(run({ scene, camera, x: 0.5, y: 0.5 }).get('changed')).toBe(TRIGGER) // onto
    expect(run({ scene, camera, x: 0.5, y: 0.5 }).get('changed')).toBe(0) // still on
    box.visible = false
    const off = run({ scene, camera, x: 0.5, y: 0.5 })
    expect([off.get('hit'), off.get('changed')]).toEqual([false, TRIGGER])
  })

  it('with nothing wired it reports no hit', () => {
    expect(run({}).get('hit')).toBe(false)
  })

  it("doesn't hit the grid, particle batches or anything marked noPick", () => {
    const { scene, camera } = world()
    scene.children.forEach((c) => (c.userData.noPick = true)) // the box too: nothing pickable left
    const grid = new THREE.GridHelper(10, 10)
    grid.rotation.x = Math.PI / 2 // facing the camera, right in the ray's path
    scene.add(grid)
    const batch = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial())
    batch.type = 'VFXBatch'
    batch.position.z = 1
    scene.add(batch)
    expect(run({ scene, camera, x: 0.5, y: 0.5 }).get('hit')).not.toBe(true)
  })
})

