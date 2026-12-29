import { beforeEach, describe, expect, it, vi } from 'vitest'

// Mocks its service and the renderer: the vector grid records from node.vectors.ts instead.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const h = vi.hoisted(() => ({ asks: [] as unknown[], answer: { picture: null, error: null } as { picture: unknown; error: string | null }, disposed: 0 }))
vi.mock('@/services/share/pictures', () => ({
  sharedPicture: (id: string, ask: unknown) => (h.asks.push([id, ask]), ask ? h.answer : { picture: null, error: null }),
}))
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({
  getThreeShaderRenderer: () => ({ createTexture: (image: unknown) => ({ image, dispose: () => h.disposed++ }), updateTexture: () => {} }),
}))

import spec from '@latch/engine-ts/nodes/inputs/syphon-spout-in'
import { runFrames } from '../../../../../tests/helpers/testNode'

beforeEach(() => Object.assign(h, { asks: [], answer: { picture: null, error: null }, disposed: 0 }))

describe('syphon-spout-in (Syphon / Spout In)', () => {
  it('waits without an error until the picture is there', async () => {
    const [frame] = await runFrames(spec, [{ controls: { source: 'Arena: Composition' } }], 'i1')
    expect(h.asks).toEqual([['i1', { source: 'Arena: Composition', flip: false }]])
    expect(Object.fromEntries(frame)).toEqual({ texture: null, width: 0, height: 0, connected: false })
  })

  it('gives the picture as a texture, and frees it when switched off', async () => {
    h.answer.picture = { image: 'canvas', width: 64, height: 48 }
    const [on, off] = await runFrames(spec, [{}, { controls: { enabled: false } }], 'i2')
    expect([on.get('width'), on.get('height'), on.get('connected')]).toEqual([64, 48, true])
    expect(on.get('texture')).toMatchObject({ image: 'canvas' })
    expect([off.get('connected'), h.disposed]).toEqual([false, 1])
    expect(h.asks.at(-1)).toEqual(['i2', null])
  })
})
