import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({
  calls: [] as string[],
  fxRenders: 0,
  fxDisposed: 0,
  toneSeen: [] as number[],
}))

vi.mock('@/services/visual/ThreeRenderer', async () => {
  const THREE = await import('three')
  const gl = { toneMapping: 0, toneMappingExposure: 1, render: () => { h.toneSeen.push(gl.toneMapping); h.calls.push('render') } }
  const canvas = { width: 64, height: 64 }
  return {
    THREE,
    getThreeRenderer: () => ({
      renderToCanvas: (_s: unknown, _c: unknown, _w: number, _h: number, draw?: (r: unknown) => void) => {
        h.calls.push('canvas')
        draw?.(gl)
      },
      getCanvas: () => canvas,
      getRenderer: () => gl,
    }),
  }
})
vi.mock('@/services/visual/depthPicture', async (orig) => {
  const real = await orig<typeof import('@/services/visual/depthPicture')>()
  class DepthPicture {
    draw(_s: unknown, _c: unknown, _w: number, _h: number, range: number) { h.calls.push(`depth ${range}`); return 'depth' }
    dispose() { h.calls.push('depth freed') }
  }
  return { ...real, DepthPicture }
})
vi.mock('@/services/visual/postfx', async (orig) => {
  const real = await orig<typeof import('@/services/visual/postfx')>()
  class PostFx {
    render() { h.fxRenders++ }
    dispose() { h.fxDisposed++ }
  }
  return { ...real, PostFx }
})

import * as THREE from 'three'
import spec from '@latch/engine-ts/nodes/3d/render-3d'
import { readPostFx, passPlan, hasEffects, withToneMapping } from '@/services/visual/postfx'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { registerAvatar, unregisterAvatar } from '@/services/visual/avatars'
import { collectedLifecycles } from '@/engine/nodeState'
import type { Avatar } from '@hackbuild/avatar/three'

// It mocks the 3D renderer, so its runs aren't the app's: the vector grid's are what the native
// replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const inputs = { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera() }

beforeEach(() => {
  resetNodeState()
  h.calls = []
  h.fxRenders = 0
  h.fxDisposed = 0
  h.toneSeen = []
  // happy-dom canvases have no 2D context; the node falls back to the shared canvas.
})

describe('postfx settings', () => {
  it('ignores effect toggles while the Effects section is off', () => {
    const s = readPostFx((id) => ({ bloom: true, vignette: true })[id as 'bloom'])
    expect(hasEffects(s)).toBe(false)
    expect(passPlan(s)).toEqual(['render', 'output'])
  })

  it('orders passes depth effects first, then bloom, output, and vignette in display range', () => {
    const c: Record<string, unknown> = { effects: true, bloom: true, dof: true, ao: true, vignette: true }
    expect(passPlan(readPostFx((id) => c[id]))).toEqual(['render', 'ao', 'dof', 'bloom', 'output', 'vignette'])
  })

  it('clamps bad values and falls back to no tone mapping', () => {
    const c: Record<string, unknown> = { toneMapping: 'bogus', exposure: -3, aoIntensity: 7, focus: 'x' }
    const s = readPostFx((id) => c[id])
    expect(s.toneMapping).toBe('none')
    expect(s.exposure).toBe(0)
    expect(s.aoIntensity).toBe(1)
    expect(s.focus).toBe(5)
  })

  it('puts the shared renderer\'s tone mapping back after a render, even if drawing throws', () => {
    const r = { toneMapping: THREE.NoToneMapping, toneMappingExposure: 1 } as THREE.WebGLRenderer
    const s = readPostFx((id) => ({ toneMapping: 'agx', exposure: 2 })[id as 'exposure'])
    let seen = -1
    withToneMapping(r, s, () => { seen = r.toneMapping })
    expect(seen).toBe(THREE.AgXToneMapping)
    expect(() => withToneMapping(r, s, () => { throw new Error('x') })).toThrow()
    expect(r.toneMapping).toBe(THREE.NoToneMapping)
    expect(r.toneMappingExposure).toBe(1)
  })
})

describe('render-3d', () => {
  it('renders straight to the canvas with tone mapping when no effects are on', async () => {
    await runFrames(spec, [{ inputs, controls: { toneMapping: 'aces' } }], 'r1')
    expect(h.calls).toEqual(['canvas', 'render'])
    expect(h.toneSeen).toEqual([THREE.ACESFilmicToneMapping])
    expect(h.fxRenders).toBe(0)
  })

  it('runs the composer when an effect is on, and frees it when effects go off or on Stop', async () => {
    await runFrames(spec, [{ inputs, controls: { effects: true, bloom: true } }], 'r1')
    expect(h.fxRenders).toBe(1)
    await runFrames(spec, [{ inputs, controls: { effects: false, bloom: true } }], 'r1')
    expect(h.fxDisposed).toBe(1)
    await runFrames(spec, [{ inputs, controls: { effects: true, vignette: true } }], 'r1')
    resetNodeState()
    expect(h.fxDisposed).toBe(2)
  })

  it('draws the depth after the picture, which Include Depth leaves as it was', async () => {
    const controls = { includeDepth: true, depthRange: 4 }
    const out = await runFrames(spec, [{ inputs, controls }, { inputs, controls: { ...controls, toneMapping: 'agx' } }], 'r1')
    expect(h.calls).toEqual(['canvas', 'render', 'depth 4', 'canvas', 'render', 'depth 4'])
    expect(h.toneSeen).toEqual([THREE.NoToneMapping, THREE.AgXToneMapping])
    expect(out.map((o) => o.get('depth'))).toEqual(['depth', 'depth'])
    expect(out[0].get('texture')).toBeInstanceOf(HTMLCanvasElement)
  })

  it('frees the depth picture when Include Depth goes off, and on Stop', async () => {
    const out = await runFrames(spec, [{ inputs, controls: { includeDepth: true } }, { inputs, controls: {} }], 'r1')
    expect(h.calls.at(-1)).toBe('depth freed')
    expect(out[1].get('depth')).toBe(null)
    await runFrames(spec, [{ inputs, controls: { includeDepth: true } }], 'r1')
    h.calls = []
    resetNodeState()
    expect(h.calls).toEqual(['depth freed'])
  })

  it('applies avatars before it draws, once a frame', async () => {
    const order: string[] = []
    const update = vi.fn(() => order.push('avatar'))
    const handle = registerAvatar({ root: new THREE.Group(), update, dispose() {} } as unknown as Avatar)
    h.calls = []
    for (const l of collectedLifecycles()) l.beginFrame?.()
    await runFrames(spec, [{ inputs }, { inputs }], 'r-av') // two draws in one frame
    for (const l of collectedLifecycles()) l.endFrame?.()
    expect(update).toHaveBeenCalledTimes(1)
    for (const l of collectedLifecycles()) l.beginFrame?.()
    await runFrames(spec, [{ inputs }], 'r-av')
    expect(update).toHaveBeenCalledTimes(2)
    unregisterAvatar(handle)
  })
})
