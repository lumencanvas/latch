import { describe, it, expect, afterEach, vi } from 'vitest'
import spec, { gpuParticlesStates, CPU_MAX } from '@latch/engine-ts/nodes/3d/gpu-particles'
import pointsSpec, { pointsStates } from '@latch/engine-ts/nodes/3d/points-3d'
import { cpuStep, initialState } from './kernels'
import { particleShader } from '@latch/engine-ts/services/gpu/compute'
import { areTypesCompatible as canConnect } from '@/utils/connections'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'
import type * as THREE from 'three'

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0))
}

afterEach(() => {
  resetNodeState()
  vi.unstubAllGlobals()
})

describe('GPU Particles kernels', () => {
  it('start from a seed: the same seed, the same particles', () => {
    expect(initialState('swirl', 100, 7)).toEqual(initialState('swirl', 100, 7))
    expect(initialState('swirl', 100, 7)).not.toEqual(initialState('swirl', 100, 8))
    const s = initialState('swirl', 500, 1)
    for (let i = 0; i < 500; i++) expect(Math.hypot(s[i * 8], s[i * 8 + 1], s[i * 8 + 2])).toBeLessThanOrEqual(2)
  })

  it('a fountain falls and comes back up from the spout; an orbit stays near its radius', () => {
    const s = initialState('fountain', 200, 3)
    const out = new Float32Array(200 * 4)
    let t = 0
    for (let f = 0; f < 240; f++) cpuStep('fountain', s, out, { t: (t += 1 / 60), dt: 1 / 60, seed: 3, a: 0.5, b: 0.5 })
    const ys = Array.from({ length: 200 }, (_, i) => out[i * 4 + 1])
    expect(Math.max(...ys)).toBeGreaterThan(0) // thrown up
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(-1.2) // and respawned, not falling forever

    const o = initialState('orbit', 50, 2)
    const r0 = Array.from({ length: 50 }, (_, i) => Math.hypot(o[i * 8], o[i * 8 + 2]))
    const oo = new Float32Array(50 * 4)
    for (let f = 0; f < 120; f++) cpuStep('orbit', o, oo, { t: f / 60, dt: 1 / 60, seed: 2, a: 0.5, b: 0.5 })
    for (let i = 0; i < 50; i++) expect(Math.abs(Math.hypot(oo[i * 4], oo[i * 4 + 2]) - r0[i])).toBeLessThan(0.5 * r0[i])
  })

  it('a custom body goes inside the WGSL template', () => {
    const code = particleShader('p = p + v * dt;')
    expect(code).toContain('p = p + v * dt;')
    expect(code).toMatch(/@compute @workgroup_size\(64\)/)
  })
})

describe('GPU Particles without WebGPU', () => {
  it('runs a preset on the CPU (capped), and says a custom kernel needs WebGPU', async () => {
    vi.stubGlobal('navigator', { ...navigator, gpu: undefined })
    const controls = { kernel: 'swirl', count: CPU_MAX + 5000, seed: 1 }
    await runNode(spec, { nodeId: 'g1', inputs: {}, controls })
    await settle()
    const out = await runNode(spec, { nodeId: 'g1', inputs: {}, controls })
    expect(out.get('count')).toBe(CPU_MAX)
    expect(out.get('status')).toMatch(/No WebGPU here: running 20,000 on the CPU/)
    const buf = out.get('positions') as { data: Float32Array; stride: number; version: number }
    expect(buf.stride).toBe(4)
    const v = buf.version
    await runNode(spec, { nodeId: 'g1', inputs: {}, controls })
    expect(buf.version).toBe(v + 1) // a new step each frame

    await runNode(spec, { nodeId: 'g2', inputs: {}, controls: { kernel: 'custom' } })
    await settle()
    const c = await runNode(spec, { nodeId: 'g2', inputs: {}, controls: { kernel: 'custom' } })
    expect(c.get('status')).toMatch(/custom kernel needs WebGPU/)
    gpuParticlesStates.delete('g1')
  })
})

describe('Points 3D', () => {
  it('draws a buffer, uploading only when its version changes, and a list too', async () => {
    const data = new Float32Array([1, 2, 3, 1, 4, 5, 6, 1])
    const buf = { data, stride: 4, count: 2, version: 1 }
    let out = await runNode(pointsSpec, { nodeId: 'p1', inputs: { positions: buf }, controls: {} })
    const pts = out.get('object') as THREE.Points
    const attr = pts.geometry.getAttribute('position') as THREE.InterleavedBufferAttribute
    expect([attr.getX(1), attr.getY(1), attr.getZ(1)]).toEqual([4, 5, 6])
    expect(out.get('count')).toBe(2)
    const uploaded = attr.data.version
    await runNode(pointsSpec, { nodeId: 'p1', inputs: { positions: buf }, controls: {} })
    expect(attr.data.version).toBe(uploaded) // same version: no upload
    data[4] = 9
    buf.version = 2
    await runNode(pointsSpec, { nodeId: 'p1', inputs: { positions: buf }, controls: {} })
    expect(attr.getX(1)).toBe(9)

    out = await runNode(pointsSpec, { nodeId: 'p2', inputs: { points: [[0, 1, 2], [3, 4, 5], [6, 7, 8]] }, controls: {} })
    expect(out.get('count')).toBe(3)
    pointsStates.delete('p2')
  })

  it('a new size gets a new geometry and frees the old one; nothing to draw keeps the buffer', async () => {
    const buf = (n: number, version: number) => ({ data: new Float32Array(n * 4).fill(1), stride: 4, count: n, version })
    const out = await runNode(pointsSpec, { nodeId: 'p3', inputs: { positions: buf(2, 1) }, controls: {} })
    const pts = out.get('object') as THREE.Points
    const first = pts.geometry
    const freed = vi.spyOn(first, 'dispose')
    await runNode(pointsSpec, { nodeId: 'p3', inputs: { positions: buf(5, 1) }, controls: {} })
    expect(freed).toHaveBeenCalledTimes(1)
    expect(pts.geometry).not.toBe(first)
    const second = pts.geometry
    const out2 = await runNode(pointsSpec, { nodeId: 'p3', inputs: { positions: null }, controls: {} })
    expect(out2.get('count')).toBe(0)
    expect(pts.geometry).toBe(second) // no reallocation while GPU Particles restarts
    expect(pts.geometry.drawRange.count).toBe(0)
    pointsStates.delete('p3')
  })

  it("a rebuilt kernel's buffer is uploaded even when its version repeats the last one", async () => {
    const a = { data: new Float32Array([1, 1, 1, 1]), stride: 4, count: 1, version: 3 }
    const out = await runNode(pointsSpec, { nodeId: 'p4', inputs: { positions: a }, controls: {} })
    const pts = out.get('object') as THREE.Points
    const b = { data: new Float32Array([7, 7, 7, 1]), stride: 4, count: 1, version: 3 } // a new kernel, same number
    await runNode(pointsSpec, { nodeId: 'p4', inputs: { positions: b }, controls: {} })
    expect((pts.geometry.getAttribute('position') as THREE.InterleavedBufferAttribute).getX(0)).toBe(7)
    pointsStates.delete('p4')
  })

  it('a buffer port connects to buffer and any only', () => {
    expect(canConnect('buffer', 'buffer')).toBe(true)
    expect(canConnect('buffer', 'any')).toBe(true)
    expect(canConnect('buffer', 'data')).toBe(false)
    expect(canConnect('data', 'buffer')).toBe(false)
  })

  it('Stop and delete free the GPU buffers', () => {
    const dispose = vi.fn()
    const st = gpuParticlesStates.getOrCreate('g9', () => ({ key: 'k', kernel: { dispose } as never, building: false, gen: 0, error: '', t: 0, cpu: null, mode: 'gpu', blocked: '' }))
    gpuParticlesStates.delete('g9')
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(st.kernel).toBeNull()
  })
})
