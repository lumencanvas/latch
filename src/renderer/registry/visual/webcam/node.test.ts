import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ on: new Map<string, { device: string; videoWidth: number; videoHeight: number }>(), shown: [] as string[] }))
vi.mock('@/services/visual/cameras', () => ({
  cameras: {
    get: (device: string) => h.on.get(device) ?? null,
    open: async (device: string) => {
      h.on.set(device, { device, videoWidth: 640, videoHeight: 480 })
      return h.on.get(device)
    },
    close: (device: string) => h.on.delete(device),
  },
}))
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({
  getThreeShaderRenderer: () => ({
    createTexture: (video: { device: string }) => (h.shown.push(video.device), { dispose: () => {} }),
    updateTexture: (_: unknown, video: { device: string }) => void h.shown.push(video.device),
  }),
}))

import spec from '@latch/engine-ts/nodes/visual/webcam'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// Its cameras and renderer are mocks standing in for nothing the native side has: the vectors
// come from node.vectors.ts, on the recorders' scripted camera.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const show = (nodeId: string, controls: Record<string, unknown> = {}) => runFrames(spec, [{ controls }], nodeId)

beforeEach(() => {
  resetNodeState()
  h.on.clear()
  h.shown = []
})

describe('webcam (Webcam)', () => {
  it('turns the camera off when the flow stops, or the last node on it is turned off', async () => {
    await show('w1')
    await show('w2')
    await show('w1', { enabled: false })
    expect(h.on.size).toBe(1)
    await show('w2', { enabled: false })
    expect(h.on.size).toBe(0)
    await show('w1')
    resetNodeState()
    expect(h.on.size).toBe(0)
  })

  it('shows the camera picked, beside a node that shows another', async () => {
    await show('w1', { device: 'desk' })
    await show('w2', { device: 'usb' })
    expect(h.shown).toEqual(['desk', 'usb'])
    // Another one picked while it films.
    await show('w1', { device: 'usb' })
    expect([h.shown.at(-1), [...h.on.keys()]]).toEqual(['usb', ['usb']])
  })
})
