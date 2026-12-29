import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ ticks: 0, holds: 0, releases: 0, detached: 0 }))
vi.mock('@/services/engine', () => ({
  getExecutionEngine: () => ({ tick: () => { h.ticks++ }, keepAwake: () => { h.holds++; return () => { h.releases++ } } }),
}))
vi.mock('@/services/input/pointer', () => ({ attachPointerSurface: () => () => { h.detached++ } }))
vi.mock('@/services/output/surface', () => ({
  peekOutputSurface: (id: string) => (id === 'out' ? { hasFrame: true, version: 1, canvas: { width: 1920, height: 1080 } } : undefined),
}))

import { _resetOutputWindows, closeOutputWindow, fitRect, isOutputWindowOpen, openOutputWindow, outputPageUrl, windowFeatures } from '@/services/output/windows'
import { collectedLifecycles } from '@/engine/nodeState'

function fakePopup() {
  const doc = document.implementation.createHTMLDocument('out')
  const canvas = doc.createElement('canvas')
  canvas.id = 'output'
  const drawn: unknown[][] = []
  const ops: string[] = []
  ;(canvas as unknown as { getContext: () => unknown }).getContext = () => ({
    drawImage: (...a: unknown[]) => { drawn.push(a); ops.push('draw') },
    clearRect: () => ops.push('clear'),
    fillRect: () => {}, set fillStyle(_v: string) {}, set imageSmoothingQuality(_v: string) {},
  })
  doc.body.appendChild(canvas)
  const hint = doc.createElement('p')
  hint.id = 'hint'
  doc.body.appendChild(hint)
  const frames: Array<() => void> = []
  const win = {
    document: doc, closed: false, innerWidth: 1000, innerHeight: 1000, devicePixelRatio: 1,
    navigator: {}, focus: vi.fn(), close() { this.closed = true },
    requestAnimationFrame: (cb: () => void) => frames.push(cb), cancelAnimationFrame: () => {},
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (t: number) => clearTimeout(t),
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }
  return { win, canvas, drawn, ops, runFrame: () => frames.shift()?.() }
}
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 50 && !ok(); i++) await new Promise((r) => setTimeout(r, 10))
}

let popup: ReturnType<typeof fakePopup>
let opened: Array<[string, string, string]>
beforeEach(() => {
  Object.assign(h, { ticks: 0, holds: 0, releases: 0, detached: 0 })
  popup = fakePopup()
  opened = []
  vi.spyOn(window, 'open').mockImplementation(((url: string, name: string, features: string) => {
    opened.push([url, name, features])
    return popup.win as unknown as Window
  }) as typeof window.open)
})
afterEach(() => {
  _resetOutputWindows()
  vi.restoreAllMocks()
})

describe('output windows', () => {
  it('goes on showing after a frame that fails', async () => {
    openOutputWindow('out')
    await until(() => h.holds > 0)
    const tick = vi.spyOn(popup.canvas, 'getContext').mockImplementationOnce(() => { throw new Error('lost') })
    expect(() => popup.runFrame()).toThrow('lost')
    tick.mockRestore()
    h.ticks = 0
    popup.runFrame()
    popup.runFrame()
    expect(h.ticks).toBe(2)
  })

  it('opens output.html for the node, sets up when the page is there, and draws letterboxed', async () => {
    expect(openOutputWindow('out', { fullscreen: true })).toBe('opened')
    expect(opened[0][0]).toMatch(/\/output\.html\?id=out&fullscreen=1$/)
    expect(opened[0][1]).toBe('latch-output-out')
    await until(() => h.holds === 1)
    popup.runFrame()
    // A 16:9 output in a square window: the canvas is the output's shape.
    expect([popup.canvas.style.width, popup.canvas.style.height]).toEqual(['1000px', '563px'])
    expect(popup.drawn).toHaveLength(1)
    // Cleared first: drawImage composites, so a transparent part of the frame would keep the last.
    expect(popup.ops).toEqual(['clear', 'draw'])
    expect(h.ticks).toBe(1)
    popup.runFrame()
    expect(popup.drawn).toHaveLength(1) // nothing changed: no redraw
    expect(isOutputWindowOpen('out')).toBe(true)
  })

  it('focuses an open window instead of opening another, and lets go of everything on close', async () => {
    openOutputWindow('out')
    await until(() => h.holds === 1)
    expect(openOutputWindow('out')).toBe('focused')
    expect(popup.win.focus).toHaveBeenCalled()
    closeOutputWindow('out')
    expect([popup.win.closed, h.releases, h.detached, isOutputWindowOpen('out')]).toEqual([true, 1, 1, false])
  })

  it('closes when its node is deleted but not on Stop, and notices the person closing it', async () => {
    openOutputWindow('out')
    await until(() => h.holds === 1)
    for (const l of collectedLifecycles()) l.disposeAll() // Stop
    expect(isOutputWindowOpen('out')).toBe(true)
    for (const l of collectedLifecycles()) l.gc(new Set()) // deleted
    expect(popup.win.closed).toBe(true)

    popup = fakePopup()
    openOutputWindow('out')
    await until(() => h.holds === 2)
    popup.win.closed = true
    popup.runFrame()
    expect(isOutputWindowOpen('out')).toBe(false)
    expect(h.releases).toBe(2)
  })

  it('reports a blocked popup', () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    expect(openOutputWindow('x')).toBe('blocked')
  })

  it('places windows and fits shapes', () => {
    const s = { left: 1920, top: 0, width: 1280, height: 720 }
    expect(windowFeatures({ screen: s, fullscreen: true })).toBe('popup,left=1920,top=0,width=1280,height=720')
    expect(windowFeatures({ screen: s })).toBe('popup,left=2176,top=144,width=768,height=432')
    expect(windowFeatures({})).toBe('popup,width=960,height=540')
    expect(fitRect(16 / 9, 1600, 1600)).toEqual({ width: 1600, height: 900 })
    expect(fitRect(1, 1600, 900)).toEqual({ width: 900, height: 900 })
    expect(outputPageUrl('a b', false, 'app://latch/index.html#/')).toBe('app://latch/output.html?id=a+b')
  })
})
