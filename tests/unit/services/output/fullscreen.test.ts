import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ detached: 0, unsub: 0 }))
vi.mock('@/services/input/pointer', () => ({ attachPointerSurface: () => () => { h.detached++ } }))
vi.mock('@/services/output/surface', () => ({
  peekOutputSurface: () => ({ hasFrame: true, version: 1, canvas: { width: 1920, height: 1080 } }),
  subscribeOutputSurface: () => () => { h.unsub++ },
}))
vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })

import { closeOutputFullscreen, isOutputFullscreen, showOutputFullscreen } from '@/services/output/fullscreen'

beforeEach(() => {
  closeOutputFullscreen()
  Object.assign(h, { detached: 0, unsub: 0 })
  HTMLCanvasElement.prototype.getContext = (() => ({ drawImage: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn() })) as never
})

describe('Main Output fullscreen', () => {
  it('shows the output in an overlay that Escape removes, letting go of everything', () => {
    showOutputFullscreen('out')
    const overlay = document.querySelector('.latch-output-fullscreen')!
    expect(overlay).toBeTruthy()
    expect(overlay.getAttribute('aria-label')).toMatch(/Escape/)
    expect(isOutputFullscreen('out')).toBe(true)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(document.querySelector('.latch-output-fullscreen')).toBeNull()
    expect([h.detached, h.unsub, isOutputFullscreen()]).toEqual([1, 1, false])
  })

  it('replaces an open overlay rather than stacking another', () => {
    showOutputFullscreen('a')
    showOutputFullscreen('b')
    expect(document.querySelectorAll('.latch-output-fullscreen')).toHaveLength(1)
    expect(isOutputFullscreen('b')).toBe(true)
  })

  it('clears before each frame, so a transparent part of the output never keeps the last one', () => {
    const ops: string[] = []
    HTMLCanvasElement.prototype.getContext = (() => ({
      drawImage: () => ops.push('draw'),
      clearRect: () => ops.push('clear'),
      fillRect: () => ops.push('fill'),
    })) as never
    showOutputFullscreen('out')
    expect(ops).toEqual(['clear', 'draw'])
  })
})
