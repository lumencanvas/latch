/** Depth to 3D, on the real wasm core (read from disk in place of the app's URL load). */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as THREE from 'three'
import { createPinia, setActivePinia } from 'pinia'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'
import { runNodeAction } from '@/engine/nodeActions'
import { pendingPresses } from '@/engine/nodePresses'
import { useRuntimeStore } from '@/stores/runtime'
import { isLive } from '@latch/engine-ts/shared/3d/liveObjects'
import { cloudFrame, cloudUvs, pointColors, readDepth, reliefUvs } from '@latch/engine-ts/nodes/3d/depth-mesh-3d/build'

// It mocks the core (holding relief builds back) and the download, so its runs aren't the app's:
// the vector stories' are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const downloads = vi.hoisted(() => [] as Array<{ blob: Blob; name: string }>)
/** While set, relief builds wait for it: two can then overlap, as slow ones would. */
const hold = vi.hoisted(() => ({ gate: null as Promise<void> | null }))
vi.stubGlobal('WebGLTexture', class {}) // happy-dom has none; the texture helper checks for it
vi.mock('@/utils/download', () => ({
  downloadBlob: (blob: Blob, name: string) => downloads.push({ blob, name }),
}))

vi.mock('@latch/engine-ts/nodes/3d/depth-mesh-3d/core', async () => {
  const { readFileSync } = await import('node:fs')
  const { createRequire } = await import('node:module')
  const mod = await import('@hackbuild/depth-mesh')
  const wasm = createRequire(import.meta.url).resolve('@hackbuild/depth-mesh/depth-mesh.wasm')
  const dm = await mod.loadDepthMesh({ bytes: readFileSync(wasm) })
  const photoRelief: typeof mod.photoRelief = async (...args) => {
    const gate = hold.gate // the gate set when this build started
    if (gate) await gate
    return mod.photoRelief(...args)
  }
  const core = { mod: { ...mod, photoRelief }, dm }
  return { depthMeshCore: { get: () => core, error: () => null, load: async () => core } }
})

const { default: spec, depthMeshStates } = await import('@latch/engine-ts/nodes/3d/depth-mesh-3d')
const { registerNodeActions } = await import('@/engine/nodeActions')
registerNodeActions('depth-mesh-3d', spec.actions!)

/** Depth Estimation's shape: 0–255, a nearer disc (200) on a far wall (40). */
function disc(w = 40, h = 30): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(w * h).fill(40)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if ((x - w / 2) ** 2 + (y - h / 2) ** 2 < (h / 3) ** 2) data[y * w + x] = 200
  return { width: w, height: h, data }
}

const flush = () => new Promise((r) => setTimeout(r, 0))
const frame = (inputs: Record<string, unknown>, controls: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: 'dm1', inputs, controls })
const state = () => depthMeshStates.get('dm1')!

beforeEach(() => {
  setActivePinia(createPinia()) // Export asks whether the flow plays
  resetNodeState()
  downloads.length = 0
})

describe('depth map, framing and colour', () => {
  it("reads Depth Estimation's 0–255 map as 0–1, and 0–1 as it is", () => {
    const a = readDepth({ width: 2, height: 2, data: [0, 255, 51, 102] })!
    expect([...a.data].map((v) => +v.toFixed(2))).toEqual([0, 1, 0.2, 0.4])
    const b = readDepth({ width: 2, height: 2, data: new Float32Array([0, 0.5, 1, 0.25]) })!
    expect([...b.data]).toEqual([0, 0.5, 1, 0.25])
    expect(readDepth({ width: 4, height: 4, data: [1, 2] })).toBe(null) // too short
    expect(readDepth(null)).toBe(null)
    expect(readDepth({ width: 1, height: 9, data: new Array(9).fill(0) })).toBe(null)
  })

  it('frames the cloud Size wide halfway back', () => {
    const f = cloudFrame(100, 90, 2, 3)
    expect(f).toMatchObject({ near: 1, far: 3, zMid: 2 })
    expect(f.focal).toBeCloseTo(50) // tan 45° = 1: half the width
    expect(2 * f.zMid * Math.tan(Math.PI / 4) * f.scale).toBeCloseTo(3)
  })

  it('maps each point back to its own pixel', () => {
    // the core's camera: x = (u - w/2) z / f, y = (h/2 - v) z / f, looking down -z
    const w = 8
    const h = 6
    const f = 8
    const z = 1.6
    const at = (u: number, v: number) => [((u - w / 2) * z) / f, ((h / 2 - v) * z) / f, -z]
    const uv = cloudUvs(new Float32Array([...at(0, 0), ...at(7, 5)]), 2, w, h, f)
    expect(uv[0]).toBeCloseTo(0.5 / 8)
    expect(uv[1]).toBeCloseTo(1 - 0.5 / 6) // the top row is near v = 1
    expect(uv[2]).toBeCloseTo(7.5 / 8)
    expect(uv[3]).toBeCloseTo(1 - 5.5 / 6)
    const rgba = new Uint8Array(w * h * 4)
    rgba.set([255, 0, 0, 255], 0) // top-left red
    rgba.set([0, 0, 255, 255], (5 * w + 7) * 4) // bottom-right blue
    expect([...pointColors(rgba, w, h, uv, 2)]).toEqual([1, 0, 0, 0, 0, 1])
  })

  it("lays the picture over the relief's grid, image up on +y", () => {
    const uv = reliefUvs(new Float32Array([-15, -10, 0, 15, 10, 2]), 30, 20, 1)
    expect([...uv]).toEqual([0, 0, 1, 1])
  })
})

describe('Depth to 3D', () => {
  it('says what to wire until it has a depth map', async () => {
    const out = await frame({})
    expect(out.get('object')).toBeInstanceOf(THREE.Group)
    expect(isLive(out.get('object') as THREE.Group)).toBe(true) // Group 3D holds it, not a copy
    expect(out.get('count')).toBe(0)
    expect(out.get('status')).toMatch(/Depth Estimation's Depth Data/)
  })

  it('makes a point cloud around the origin, and Cut Background drops the far wall', async () => {
    const d = disc()
    const all = await frame({ depth: d }, { cut: 0, detail: 1 })
    const everything = all.get('count') as number
    expect(everything).toBeGreaterThan(500)
    const near = await frame({ depth: { ...d, data: d.data.slice() } }, { cut: 0.5, detail: 1 })
    const count = near.get('count') as number
    expect(count).toBeGreaterThan(50)
    expect(count).toBeLessThan(everything / 2) // only the disc is left
    const pos = state().points.geometry.getAttribute('position')
    expect(pos.count).toBe(count)
    const box = new THREE.Box3().setFromBufferAttribute(pos as THREE.BufferAttribute)
    expect(Math.abs((box.min.z + box.max.z) / 2)).toBeLessThan(0.6) // centred, not 1–2 away
    expect(state().points.geometry.getAttribute('aUv').count).toBe(count)
    expect(near.get('status')).toBe(`${count.toLocaleString()} points`)
  })

  it('rebuilds only for a new depth result or a changed setting', async () => {
    const d = disc()
    await frame({ depth: d })
    const g = state().points.geometry
    await frame({ depth: { ...d } }) // Depth Estimation wraps the same array again
    expect(state().points.geometry).toBe(g)
    await frame({ depth: { ...d } }, { detail: 3 })
    expect(state().points.geometry).not.toBe(g)
  })

  it('Size scales the cloud and the relief without rebuilding them', async () => {
    const d = disc()
    await frame({ depth: d }, { size: 2 })
    const g = state().points.geometry
    const at2 = state().points.scale.x
    await frame({ depth: { ...d }, size: 4 }, { size: 2 }) // wired: an LFO, say
    expect([state().points.geometry, state().points.scale.x]).toEqual([g, at2 * 2])
    const relief = { mode: 'relief', size: 3, printWidth: 50, cells: 30 }
    await frame({ depth: d }, relief)
    await flush()
    await frame({ depth: { ...d } }, relief)
    const r = state().relief.geometry
    await frame({ depth: { ...d } }, { ...relief, size: 6 })
    await flush()
    expect([state().relief.geometry, state().relief.scale.x]).toEqual([r, 6 / 50])
  })

  it('makes a closed relief in millimetres, sized in the scene by Size', async () => {
    const out = await frame(
      { depth: disc() },
      { mode: 'relief', size: 3, printWidth: 50, cells: 40 }
    )
    expect(out.get('status')).toBe('Making the relief…')
    await flush()
    const again = await frame(
      { depth: disc() },
      { mode: 'relief', size: 3, printWidth: 50, cells: 40 }
    )
    const st = state()
    expect(st.group.children).toEqual([st.relief])
    const { openEdges } = await import('@hackbuild/depth-mesh')
    expect(openEdges(st.mesh!.indices)).toBe(0)
    const box = new THREE.Box3().setFromBufferAttribute(
      st.relief.geometry.getAttribute('position') as THREE.BufferAttribute
    )
    expect(box.max.x - box.min.x).toBeLessThanOrEqual(50.01)
    expect(box.max.z).toBeCloseTo(4, 1) // Relief Height, the nearest point
    expect(st.relief.scale.x).toBeCloseTo(3 / 50)
    expect(again.get('count')).toBe(st.mesh!.indices.length / 3)
    expect(again.get('status')).toMatch(/triangles, 50 mm wide$/)
  })

  it('says when the background cut left no relief', async () => {
    const flat = { width: 20, height: 20, data: new Uint8Array(400).fill(90) }
    await frame({ depth: flat }, { mode: 'relief' })
    await flush()
    expect((await frame({ depth: flat }, { mode: 'relief' })).get('status')).toMatch(/no relief/)
  })

  it('exports the relief as STL and the cloud as PLY', async () => {
    const button = () => runNodeAction('depth-mesh-3d', 'export', 'dm1', {})
    expect(await button()).toMatch(/play the flow/)
    expect(pendingPresses('dm1')).toEqual([]) // or the next Play would save a file
    useRuntimeStore().start()
    await frame({ depth: disc() }, { mode: 'relief', cells: 30 })
    await flush()
    await button()
    await frame({ depth: disc() }, { mode: 'relief', cells: 30 })
    const stl = downloads[0]
    expect(stl.name).toBe('depth-relief.stl')
    // binary STL: 80-byte header, a count, 50 bytes a triangle
    expect(stl.blob.size).toBe(84 + 50 * (state().mesh!.indices.length / 3))

    await frame({ depth: disc() }, { mode: 'cloud' })
    await button()
    await frame({ depth: disc() }, { mode: 'cloud' })
    expect(downloads.map((d) => d.name)).toEqual(['depth-relief.stl', 'depth-cloud.ply'])
    const head = await downloads[1].blob.slice(0, 200).text()
    expect(head.startsWith('ply')).toBe(true)
    expect(head).toContain(`element vertex ${state().cloud!.count}`)
  })

  it("drops a relief that finishes after a newer one, and one finishing after it's gone", async () => {
    let release = () => {}
    let releaseOlder = () => {}
    hold.gate = new Promise<void>((r) => (releaseOlder = r))
    // the same 20 cells across: the older map's disc is about 20 mm wide, the newer one's 40
    await frame({ depth: disc(40, 20) }, { mode: 'relief', cells: 20 })
    hold.gate = new Promise<void>((r) => (release = r))
    await frame({ depth: disc(40, 40) }, { mode: 'relief', cells: 20 })
    hold.gate = null
    release() // the newer one finishes first,
    await flush()
    releaseOlder() // then the older one
    await flush()
    const st = state()
    const box = new THREE.Box3().setFromBufferAttribute(
      st.relief.geometry.getAttribute('position') as THREE.BufferAttribute
    )
    expect(box.max.x - box.min.x).toBeGreaterThan(30) // the newer one stayed

    // a build started, then the node stopped before it finished
    const g = st.relief.geometry
    hold.gate = new Promise<void>((r) => (release = r))
    await frame({ depth: disc(40, 20) }, { mode: 'relief', cells: 20 })
    hold.gate = null
    resetNodeState()
    release()
    await flush()
    expect(st.disposed).toBe(true)
    expect(st.relief.geometry).toBe(g)
    expect(st.mesh).toBe(null)
  })

  it('frees its geometry and materials on Stop', async () => {
    await frame({ depth: disc() })
    const st = state()
    const spies = [
      vi.spyOn(st.points.geometry, 'dispose'),
      vi.spyOn(st.points.material, 'dispose'),
      vi.spyOn(st.relief.geometry, 'dispose'),
      vi.spyOn(st.relief.material, 'dispose'),
    ]
    resetNodeState()
    for (const s of spies) expect(s).toHaveBeenCalledTimes(1)
  })

  it('Scatter moves the points on the GPU without rebuilding them; a wire overrides it', async () => {
    const d = disc()
    await frame({ depth: d })
    const g = state().points.geometry
    const u = state().points.material.uniforms
    expect(u.uScatter.value).toBe(0)
    await frame({ depth: d }, { scatter: 0.5 })
    expect(u.uScatter.value).toBe(0.5)
    await frame({ depth: d, scatter: 1.4 }, { scatter: 0.5 }) // the bass, wired
    expect(u.uScatter.value).toBe(1.4)
    await frame({ depth: d, scatter: -3 })
    expect(u.uScatter.value).toBe(0)
    expect(state().points.geometry).toBe(g)
    expect(state().points.material.vertexShader).toContain('uScatter')
  })

  it('paints with the Color picture when there is one', async () => {
    const canvas = document.createElement('canvas')
    await frame({ depth: disc(), color: canvas })
    const u = state().points.material.uniforms
    expect(u.uHasMap.value).toBe(true)
    expect(u.uMap.value).toBeInstanceOf(THREE.Texture)
    expect(state().colorImage).toBe(canvas)
    await frame({ depth: disc() }, { colorHex: '#ff0000' })
    expect(u.uHasMap.value).toBe(false)
    expect(u.uColor.value.getHexString()).toBe('ff0000')
  })
})
