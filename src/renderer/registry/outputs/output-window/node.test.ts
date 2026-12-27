import { describe, it, expect, beforeEach, vi } from 'vitest'

// Mocks its window and surface services: the vector grid records from node.vectors.ts instead.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const h = vi.hoisted(() => ({
  opens: [] as Array<[string, unknown]>, result: 'opened' as string, screens: null as unknown, surfaces: [] as unknown[],
}))
vi.mock('@/services/output/windows', () => ({
  openOutputWindow: (id: string, o: unknown) => { h.opens.push([id, o]); return h.result },
  closeOutputWindow: vi.fn(),
  isOutputWindowOpen: () => false,
  getScreens: async () => h.screens,
}))
vi.mock('@/services/output/surface', () => ({ updateOutputSurface: (_id: string, t: unknown) => h.surfaces.push(t) }))
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({ getThreeShaderRenderer: () => ({ createTexture: () => ({}), updateTexture: () => {} }) }))

import spec from '@latch/engine-ts/nodes/outputs/output-window'
import { runFrames } from '../../../../../tests/helpers/testNode'

beforeEach(() => {
  Object.assign(h, { opens: [], result: 'opened', screens: null, surfaces: [] })
})

describe('output-window (Output Window)', () => {
  it('feeds its own output surface every frame', async () => {
    await runFrames(spec, [{}], 'w1')
    expect(h.surfaces).toEqual([null])
  })

  it('opens on this screen straight away, inside the click', async () => {
    const msg = spec.actions!.open('w1', { display: 'same', fullscreen: false, keepAwake: true })
    expect(h.opens).toEqual([['w1', { screen: null, fullscreen: false, keepAwake: true }]]) // before any await
    expect(await msg).toBe('Window open')
  })

  it('asks to see the screens the first time, then opens on the other one', async () => {
    h.screens = { current: { left: 0, top: 0, width: 1440, height: 900 }, others: [{ left: 1440, top: 0, width: 1920, height: 1080, label: 'Projector' }] }
    expect(await spec.actions!.open('w2', { display: 'other' })).toBe('Window open on Projector')
    expect(h.opens[0][1]).toMatchObject({ screen: { left: 1440, label: 'Projector' }, fullscreen: true })
    // Known now: the next open happens inside the click.
    void spec.actions!.open('w3', { display: 'other' })
    expect(h.opens).toHaveLength(2)
  })

  it('says what to do when blocked', async () => {
    h.result = 'blocked'
    expect(await spec.actions!.open('w4', {})).toMatch(/allow pop-ups/)
  })
})
