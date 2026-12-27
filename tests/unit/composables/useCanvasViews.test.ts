/** Each flow's own view of the canvas, and bringing nodes into view, measured or not. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { effectScope, nextTick, ref, type EffectScope } from 'vue'
import { useCanvasViews } from '@/composables/useCanvasViews'
import { useFlowsStore } from '@/stores/flows'

let scope: EffectScope
let flows: ReturnType<typeof useFlowsStore>
let views: ReturnType<typeof useCanvasViews>
const viewport = ref({ x: 0, y: 0, zoom: 1 })
const dimensions = ref({ width: 1000, height: 800 })
let sizes: Record<string, { width: number; height: number }>

beforeEach(() => {
  setActivePinia(createPinia())
  flows = useFlowsStore()
  viewport.value = { x: 0, y: 0, zoom: 1 }
  dimensions.value = { width: 1000, height: 800 }
  sizes = {}
  scope = effectScope()
  flows.createFlow('One')
  views = scope.run(() => useCanvasViews({
    viewport, dimensions,
    setViewport: async (v: { x: number; y: number; zoom: number }) => { viewport.value = { ...v }; return true },
    findNode: (id: string) => (sizes[id] ? { dimensions: sizes[id] } : undefined),
  } as never))!
})
afterEach(() => scope.stop())

/** A node's box on the screen. */
function onScreen(id: string, size = { width: 240, height: 200 }) {
  const { position: p } = flows.activeFlow!.nodes.find((n) => n.id === id)!
  const { x, y, zoom } = viewport.value
  return { left: p.x * zoom + x, top: p.y * zoom + y, right: (p.x + size.width) * zoom + x, bottom: (p.y + size.height) * zoom + y }
}

describe('each flow has its own view', () => {
  it('a new one starts at 100%, and going back finds the other as it was left', async () => {
    flows.addNode('slider', { x: 0, y: 0 })
    const one = flows.activeFlowId!
    viewport.value = { x: -300, y: 40, zoom: 0.2 }
    flows.createFlow('Two')
    await nextTick()
    expect(viewport.value).toEqual({ x: 0, y: 0, zoom: 1 })
    viewport.value = { x: 5, y: 6, zoom: 2 }
    const two = flows.activeFlowId!
    flows.setActiveFlow(one)
    await nextTick()
    expect(viewport.value).toEqual({ x: -300, y: 40, zoom: 0.2 })
    flows.setActiveFlow(two)
    await nextTick()
    expect(viewport.value).toEqual({ x: 5, y: 6, zoom: 2 })
  })

  it('one opened for the first time is shown whole, also what the canvas never measured', async () => {
    flows.createFlow('Wide')
    const a = flows.addNode('slider', { x: -2000, y: 0 })!
    const b = flows.addNode('slider', { x: 3000, y: 900 })!
    await nextTick()
    expect(onScreen(a.id).left).toBeCloseTo(32)
    expect(onScreen(b.id).right).toBeCloseTo(968)
    expect(viewport.value.zoom).toBeLessThan(0.2)
  })
})

describe('showing the whole flow', () => {
  it('puts it in the middle, never larger than life', () => {
    const a = flows.addNode('slider', { x: 500, y: 500 })!
    sizes[a.id] = { width: 100, height: 60 }
    views.showWhole()
    expect(viewport.value.zoom).toBe(1)
    expect(onScreen(a.id, sizes[a.id])).toEqual({ left: 450, top: 370, right: 550, bottom: 430 })
  })

  it("goes no farther out than the canvas does, and does nothing where there's no room", () => {
    flows.addNode('slider', { x: 0, y: 0 })
    flows.addNode('slider', { x: 90000, y: 0 })
    views.showWhole()
    expect(viewport.value.zoom).toBe(0.1)
    viewport.value = { x: 1, y: 2, zoom: 1 }
    dimensions.value = { width: 1000, height: 60 }
    views.showWhole()
    expect(viewport.value).toEqual({ x: 1, y: 2, zoom: 1 })
  })
})

describe('revealing nodes', () => {
  it('moves nothing for what is on screen, and never zooms in', () => {
    const a = flows.addNode('slider', { x: 100, y: 100 })!
    const far = flows.addNode('slider', { x: 5000, y: 100 })!
    views.reveal([a.id])
    expect(viewport.value).toEqual({ x: 0, y: 0, zoom: 1 })
    viewport.value = { x: 0, y: 0, zoom: 0.5 }
    views.reveal([far.id])
    expect(viewport.value.zoom).toBe(0.5)
    expect(onScreen(far.id).left).toBeGreaterThan(0)
    expect(onScreen(far.id).right).toBeLessThan(1000)
    views.reveal() // all of them: out as far as it takes
    expect(onScreen(a.id).left).toBeCloseTo(32)
    expect(onScreen(far.id).right).toBeCloseTo(968)
  })

  it('ignores nodes that are gone', () => {
    flows.addNode('slider', { x: 5000, y: 100 })
    views.reveal(['nobody'])
    expect(viewport.value).toEqual({ x: 0, y: 0, zoom: 1 })
  })
})
