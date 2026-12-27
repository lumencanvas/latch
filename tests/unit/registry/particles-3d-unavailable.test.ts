/**
 * Particles 3D when three.quarks can't be loaded (a tab left open across a deploy asks for a file
 * the new build doesn't have): the node says why on its badge instead of staying silently empty,
 * and doesn't ask for the file again every frame.
 */
import { describe, it, expect, vi } from 'vitest'
import { makeContext } from '../_helpers/executionContext'

const h = vi.hoisted(() => ({ asked: 0 }))
vi.mock('@/services/visual/ThreeRenderer', async () => ({ THREE: await import('three'), getThreeRenderer: () => ({}), peekThreeRenderer: () => null }))
vi.mock('three.quarks', () => {
  h.asked++
  throw new TypeError('Failed to fetch dynamically imported module: /assets/three.quarks.esm-OLD.js')
})

import particles from '@latch/engine-ts/nodes/3d/particles-3d'

// It mocks the 3D renderer, so its runs aren't the app's: the vector grid's are what the native
// replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

describe('Particles 3D without its library', () => {
  it('shows why on the badge, and asks again only after a pause', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const step = () => particles.executor(makeContext({}, {}, { nodeId: 'px', deltaTime: 0.016 })) as Map<string, unknown>
    expect(step().get('_error')).toBeUndefined() // loading
    await new Promise((r) => setTimeout(r, 0))
    for (let i = 0; i < 30; i++) {
      const out = step()
      expect(out.get('_error')).toMatch(/Couldn't load the particle library.*reload the page/)
      expect(out.get('count')).toBe(0)
    }
    await new Promise((r) => setTimeout(r, 0))
    expect(h.asked).toBe(1)
    warn.mockRestore()
  })
})
