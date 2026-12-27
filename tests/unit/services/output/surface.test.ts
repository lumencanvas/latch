import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as THREE from 'three'

/** E9: one full-resolution output surface per Main Output, filled by a GPU blit each frame. */
const { blit } = vi.hoisted(() => ({ blit: vi.fn((_t: unknown, _c: HTMLCanvasElement) => true) }))
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({ getThreeShaderRenderer: () => ({ blitToCanvas: blit }) }))

import {
  disposeOutputSurface, drawOutputSurface, gcOutputSurfaces, getOutputSurface, peekOutputSurface,
  subscribeOutputSurface,
} from '@/services/output/surface'
import { updateOutputSurface } from '@/services/output/frames'
import { makeContext } from '../../_helpers/executionContext'
import mainOutput from '@latch/engine-ts/nodes/outputs/main-output'

function fakeCanvas() {
  const ops: string[] = []
  const ctx = {
    clearRect: () => ops.push('clear'),
    drawImage: (src: unknown) => ops.push(`draw:${(src as { id?: string }).id || 'canvas'}`),
    fillRect: () => ops.push('fill'),
    fillText: (t: string) => ops.push(`text:${t}`),
  } as unknown as CanvasRenderingContext2D
  const canvas = { width: 320, height: 180, getContext: () => ctx } as unknown as HTMLCanvasElement
  return { canvas, ops }
}

beforeEach(() => {
  blit.mockClear()
  blit.mockImplementation(() => true)
  gcOutputSurfaces(new Set())
})

describe('output surface', () => {
  it('blits each frame\'s texture into one surface per output and tells subscribers', () => {
    const seen: number[] = []
    const unsub = subscribeOutputSurface('out1', (s) => seen.push(s.version))
    const tex = new THREE.Texture()
    updateOutputSurface('out1', tex)
    updateOutputSurface('out1', tex)
    expect(blit).toHaveBeenCalledTimes(2)
    expect(blit.mock.calls[0][0]).toBe(tex)
    expect(blit.mock.calls[0][1]).toBe(getOutputSurface('out1').canvas)
    expect(getOutputSurface('out1').hasFrame).toBe(true)
    expect(seen).toEqual([1, 2])
    unsub()
    updateOutputSurface('out1', tex)
    expect(seen).toEqual([1, 2])
  })

  it('keeps the last frame when a texture has nothing to show yet', () => {
    updateOutputSurface('out1', new THREE.Texture())
    blit.mockImplementation(() => false)
    const listener = vi.fn()
    subscribeOutputSurface('out1', listener)
    updateOutputSurface('out1', new THREE.Texture())
    expect(getOutputSurface('out1')).toMatchObject({ hasFrame: true, version: 1 })
    expect(listener).not.toHaveBeenCalled()
  })

  it('marks a disconnected input once, not every frame', () => {
    const listener = vi.fn()
    subscribeOutputSurface('out1', listener)
    updateOutputSurface('out1', new THREE.Texture())
    updateOutputSurface('out1', null)
    updateOutputSurface('out1', null)
    expect(getOutputSurface('out1').hasFrame).toBe(false)
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('draws the surface scaled into a display canvas, or a No Input card', () => {
    const { canvas, ops } = fakeCanvas()
    drawOutputSurface('none', canvas)
    expect(ops).toEqual(['fill', 'text:No Input'])
    ops.length = 0
    updateOutputSurface('out1', new THREE.Texture())
    drawOutputSurface('out1', canvas)
    expect(ops).toEqual(['clear', 'draw:canvas'])
  })

  it('is freed only when its node is gone, telling subscribers', () => {
    updateOutputSurface('keep', new THREE.Texture())
    updateOutputSurface('gone', new THREE.Texture())
    const gone = getOutputSurface('gone')
    const listener = vi.fn()
    subscribeOutputSurface('gone', listener)
    gcOutputSurfaces(new Set(['keep']))
    expect(peekOutputSurface('keep')).toBeDefined()
    expect(peekOutputSurface('gone')).toBeUndefined()
    expect(gone.canvas.width).toBe(0)
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ hasFrame: false }))
    disposeOutputSurface('keep')
    expect(peekOutputSurface('keep')).toBeUndefined()
  })
})

describe('Main Output executor', () => {
  it('fills its surface from the wired texture, and clears it when unwired', () => {
    const tex = new THREE.Texture()
    mainOutput.executor(makeContext({ texture: tex }, {}, { nodeId: 'mo1' }))
    expect(blit).toHaveBeenCalledWith(tex, getOutputSurface('mo1').canvas)
    expect(getOutputSurface('mo1').hasFrame).toBe(true)
    mainOutput.executor(makeContext({}, {}, { nodeId: 'mo1' }))
    expect(getOutputSurface('mo1').hasFrame).toBe(false)
  })
})
