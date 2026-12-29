import { beforeEach, describe, expect, it, vi } from 'vitest'

// Mocks its service: the vector grid records from node.vectors.ts instead.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const h = vi.hoisted(() => ({ asks: [] as unknown[], error: null as string | null }))
vi.mock('@/services/share/pictures', () => ({
  sharePicture: (id: string, ask: unknown, texture: unknown) => (h.asks.push([id, ask, texture]), ask ? h.error : null),
}))

import * as THREE from 'three'
import spec from '@latch/engine-ts/nodes/outputs/syphon-spout-out'
import { runFrames } from '../../../../../tests/helpers/testNode'

beforeEach(() => Object.assign(h, { asks: [], error: null }))

describe('syphon-spout-out (Syphon / Spout Out)', () => {
  it('shares its texture under its name, and lets go once when switched off', async () => {
    const texture = new THREE.Texture()
    const frames = await runFrames(spec, [
      { inputs: { texture }, controls: { name: ' Wall ', flip: true } },
      { inputs: { texture }, controls: { enabled: false } },
      { inputs: { texture }, controls: { enabled: false } },
    ], 'o1')
    expect(h.asks).toEqual([['o1', { name: 'Wall', flip: true }, texture], ['o1', null, null]])
    expect(frames.map((f) => f.get('sharing'))).toEqual([true, false, false])
  })

  it("says why it can't", async () => {
    h.error = 'needs a Mac'
    const [frame] = await runFrames(spec, [{}], 'o2')
    expect([frame.get('sharing'), frame.get('_error')]).toEqual([false, 'needs a Mac'])
  })
})
