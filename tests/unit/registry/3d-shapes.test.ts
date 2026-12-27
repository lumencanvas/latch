/** Lathe 3D and Line 3D (parity plan 5.6), and the point lists they read. */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as THREE from 'three'
import { makeContext } from '../_helpers/executionContext'

vi.mock('@/services/visual/ThreeRenderer', async () => {
  const T = await import('three')
  const stub = {
    createMaterial: (o: { color?: number; side?: string } = {}) =>
      new T.MeshStandardMaterial({ color: o.color ?? 0x808080, side: o.side === 'double' ? T.DoubleSide : T.FrontSide }),
    disposeNode: () => {},
  }
  return { THREE: T, getThreeRenderer: () => stub, peekThreeRenderer: () => null }
})
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({ getThreeShaderRenderer: () => ({}) }))

import lathe from '@latch/engine-ts/nodes/3d/lathe-3d'
import line from '@latch/engine-ts/nodes/3d/line-3d'
import heightfield from '@latch/engine-ts/nodes/3d/heightfield-3d'
import { parsePoints, MAX_POINTS } from '@latch/engine-ts/shared/3d/points'
import { dispose3DNode, disposeAll3DNodes, nodeObjects } from '@latch/engine-ts/shared/3d/shared'

// It mocks the 3D renderer, so its runs aren't the app's: the vector grid's are what the native
// replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const run = (node: typeof lathe, id: string, inputs: Record<string, unknown> = {}, controls: Record<string, unknown> = {}) =>
  node.executor(makeContext(inputs, controls, { nodeId: id })) as Map<string, unknown>

beforeEach(() => disposeAll3DNodes())

describe('point lists', () => {
  it('reads typed text, flat numbers, [x, y, z] and {x, y, z} items', () => {
    expect(parsePoints('0, 1; 2 3 ; x, 4', 2)).toEqual([[0, 1, 0], [2, 3, 0]])
    expect(parsePoints([1, 2, 3, 4, 5, 6, 7], 3)).toEqual([[1, 2, 3], [4, 5, 6]])
    expect(parsePoints([1, 2, 3, 4], 2)).toEqual([[1, 2, 0], [3, 4, 0]])
    expect(parsePoints([[1, 2], { x: 3, y: 4, z: 5 }, 'nope', [NaN, 1]], 3)).toEqual([[1, 2, 0], [3, 4, 5]])
    expect(parsePoints(new Array(MAX_POINTS * 3 + 9).fill(1), 3)).toHaveLength(MAX_POINTS)
    expect(parsePoints(undefined, 3)).toEqual([])
  })
})

describe('Lathe 3D', () => {
  it('spins the profile; rebuilds only when it changes; a wired profile wins', () => {
    const a = run(lathe, 'l', {}, { profile: '0,0; 1,0; 1,2', segments: 8 }).get('object') as THREE.Mesh
    expect(a.geometry).toBeInstanceOf(THREE.LatheGeometry)
    const params = (a.geometry as THREE.LatheGeometry).parameters
    expect([params.points.length, params.segments, params.phiLength]).toEqual([3, 8, Math.PI * 2])
    const g = a.geometry
    expect((run(lathe, 'l', {}, { profile: '0,0; 1,0; 1,2', segments: 8 }).get('object') as THREE.Mesh).geometry).toBe(g)
    const b = run(lathe, 'l', { profile: [0, 0, 2, 1] }, { profile: '0,0; 1,0; 1,2', angle: 180 }).get('object') as THREE.Mesh
    expect((b.geometry as THREE.LatheGeometry).parameters.points.map((p) => [p.x, p.y])).toEqual([[0, 0], [2, 1]])
    expect((b.geometry as THREE.LatheGeometry).parameters.phiLength).toBeCloseTo(Math.PI)
  })

  it('says so when the profile is too short, and still gives an object', () => {
    const out = run(lathe, 'l2', {}, { profile: '1, 1' })
    expect(out.get('object')).toBeInstanceOf(THREE.Mesh)
    expect(String(out.get('_error'))).toMatch(/two points/)
  })
})

describe('Line 3D', () => {
  it('a thin line through the points, closed as a loop, smooth as a curve', () => {
    const l = run(line, 'p', {}, { points: '0,0,0; 1,0,0; 1,1,0', color: '#ff0000' }).get('object') as THREE.Line
    expect(l).toBeInstanceOf(THREE.Line)
    expect(l.geometry.getAttribute('position').count).toBe(3)
    expect((l.material as THREE.LineBasicMaterial).color.getHexString()).toBe('ff0000')
    const loop = run(line, 'p', {}, { points: '0,0,0; 1,0,0; 1,1,0', closed: true }).get('object')
    expect(loop).toBeInstanceOf(THREE.LineLoop)
    const smooth = run(line, 'p', { points: [0, 0, 0, 1, 0, 0, 1, 1, 0] }, { smooth: true, closed: true }).get('object') as THREE.Line
    expect(smooth.geometry.getAttribute('position').count).toBeGreaterThan(10)
  })

  it('becomes a tube with a thickness (and back), freeing what it replaces', () => {
    const thin = run(line, 't', {}, { points: '0,0,0; 2,0,0' }).get('object') as THREE.Line
    const freed = vi.spyOn(thin.geometry, 'dispose')
    const tube = run(line, 't', { thickness: 0.2 }, { points: '0,0,0; 2,0,0' }).get('object') as THREE.Mesh
    expect(tube).toBeInstanceOf(THREE.Mesh)
    expect(tube.geometry).toBeInstanceOf(THREE.TubeGeometry)
    expect((tube.geometry as THREE.TubeGeometry).parameters.radius).toBeCloseTo(0.1)
    expect(freed).toHaveBeenCalled()
    const tubeFreed = vi.spyOn(tube.geometry, 'dispose')
    expect(run(line, 't', {}, { points: '0,0,0; 2,0,0' }).get('object')).toBeInstanceOf(THREE.Line)
    expect(tubeFreed).toHaveBeenCalled()
  })

  it('deleting the node frees the line', () => {
    const l = run(line, 'd', {}, {}).get('object') as THREE.Line
    const freed = vi.spyOn(l.geometry, 'dispose')
    dispose3DNode('d')
    expect(freed).toHaveBeenCalled()
    expect(nodeObjects.has('d')).toBe(false)
  })
})

describe('Heightfield 3D', () => {
  const tex = () => new THREE.DataTexture(new Uint8Array(4), 1, 1)

  it('a flat grid lifted on the GPU by the height map, with its own material', () => {
    const map = tex()
    const mesh = run(heightfield, 'h', { heightMap: map, height: 2 }, { width: 10, depth: 6, resolution: 32 }).get('object') as THREE.Mesh
    const geo = mesh.geometry as THREE.PlaneGeometry
    expect([geo.parameters.width, geo.parameters.height, geo.parameters.widthSegments]).toEqual([10, 6, 32])
    const box = new THREE.Box3().setFromBufferAttribute(geo.getAttribute('position') as THREE.BufferAttribute)
    expect(box.max.y - box.min.y).toBeCloseTo(0) // lying flat: displacement lifts it along +Y
    const mat = mesh.material as THREE.MeshStandardMaterial
    expect([mat.displacementMap, mat.bumpMap, mat.displacementScale]).toEqual([map, map, 2])
  })

  it('rebuilds geometry only when its size changes; a removed map makes three rebuild the shader', () => {
    const map = tex()
    const a = run(heightfield, 'h2', { heightMap: map }, { resolution: 16 }).get('object') as THREE.Mesh
    const g = a.geometry
    const mat = a.material as THREE.MeshStandardMaterial
    const version = mat.version
    expect((run(heightfield, 'h2', { heightMap: map }, { resolution: 16 }).get('object') as THREE.Mesh).geometry).toBe(g)
    expect(mat.version).toBe(version) // nothing changed: no shader rebuild every frame
    run(heightfield, 'h2', {}, { resolution: 16 })
    expect(mat.displacementMap).toBeNull()
    expect(mat.version).toBeGreaterThan(version)
    const freed = vi.spyOn(g, 'dispose')
    run(heightfield, 'h2', {}, { resolution: 64 })
    expect(freed).toHaveBeenCalled()
  })
})

