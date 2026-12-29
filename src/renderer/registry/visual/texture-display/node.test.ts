import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as THREE from 'three'

const h = vi.hoisted(() => ({
  draws: [] as Array<{ texture: unknown; canvas: HTMLCanvasElement }>,
}))
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({
  getThreeShaderRenderer: () => ({
    renderToCanvas: (texture: unknown, canvas: HTMLCanvasElement) =>
      h.draws.push({ texture, canvas }),
  }),
}))

import spec from '@latch/engine-ts/nodes/visual/texture-display'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

let now = 0
const show = async (texture: unknown, at = now, nodeId = 'td') => {
  now = at
  return (await runNode(spec, { nodeId, inputs: { texture } })).get(
    '_display'
  ) as HTMLCanvasElement | null
}
const texture = (width: number, height: number) => {
  const t = new THREE.Texture()
  t.image = { width, height }
  return t
}

beforeEach(() => {
  resetNodeState()
  h.draws.length = 0
  now = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
})
afterEach(() => vi.restoreAllMocks())

describe('texture-display (Texture Display)', () => {
  it('shows nothing without a texture, or for something that is not one', async () => {
    expect(await show(null)).toBe(null)
    expect(await show({ width: 2 })).toBe(null)
    expect(h.draws).toHaveLength(0)
  })

  it('shows a canvas (Render 3D’s output) as it is', async () => {
    const canvas = document.createElement('canvas')
    expect(await show(canvas)).toBe(canvas)
    expect(h.draws).toHaveLength(0)
  })

  it('draws a texture into its own canvas, at the texture’s size', async () => {
    const t = texture(320, 180)
    const canvas = (await show(t))!
    expect(h.draws).toEqual([{ texture: t, canvas }])
    expect([canvas.width, canvas.height]).toEqual([320, 180])
    // each node draws into its own canvas, not a shared one
    expect(await show(t, now, 'other')).not.toBe(canvas)
  })

  it('reads a video texture’s size from the video', async () => {
    const t = new THREE.Texture()
    t.image = { videoWidth: 640, videoHeight: 360, width: 0, height: 0 }
    const canvas = (await show(t))!
    expect([canvas.width, canvas.height]).toEqual([640, 360])
  })

  it('redraws at most 30 times a second', async () => {
    const t = texture(8, 8)
    const canvas = await show(t, 1000)
    expect(await show(t, 1010)).toBe(canvas) // still shown, not redrawn
    await show(t, 1020)
    expect(h.draws).toHaveLength(1)
    await show(t, 1034)
    expect(h.draws).toHaveLength(2)
  })

  it('on Stop empties its canvas', async () => {
    const canvas = (await show(texture(64, 64)))!
    resetNodeState()
    expect([canvas.width, canvas.height]).toEqual([0, 0])
  })
})
