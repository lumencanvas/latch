import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  attachPointerSurface, beginPointerFrame, getPointer, resetPointer, shadertoyMouse,
} from '@/services/input/pointer'

/** E7: one normalised pointer over output surfaces, read by shaders as Shadertoy's iMouse. */

function surface(): HTMLElement {
  const el = document.createElement('canvas')
  // 200 × 100 at (10, 20) on the page.
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    left: 10, top: 20, width: 200, height: 100, right: 210, bottom: 120, x: 10, y: 20, toJSON: () => ({}),
  } as DOMRect)
  el.setPointerCapture = vi.fn()
  document.body.appendChild(el)
  return el
}

function fire(el: HTMLElement, type: string, clientX: number, clientY: number, buttons = 0) {
  el.dispatchEvent(new PointerEvent(type, { clientX, clientY, buttons, pointerId: 1, pointerType: 'mouse', pressure: buttons ? 0.5 : 0 }))
}

beforeEach(() => resetPointer())

describe('pointer surface', () => {
  it('normalises to 0–1 with the origin at the bottom left', () => {
    const el = surface()
    attachPointerSurface(el, 'main-output')
    fire(el, 'pointermove', 60, 95) // 50 px in, 75 px down of 100
    const p = getPointer()
    expect(p.x).toBeCloseTo(0.25)
    expect(p.y).toBeCloseTo(0.25)
    expect(p.inside).toBe(true)
    expect(p.area).toBe('main-output')
    expect(p.down).toBe(false)
  })

  it('tracks a press and drag, keeps the drag position after release, and captures the pointer', () => {
    const el = surface()
    attachPointerSurface(el, 'main-output')
    fire(el, 'pointerdown', 10, 120, 1) // bottom left
    expect(el.setPointerCapture).toHaveBeenCalledWith(1)
    expect(getPointer()).toMatchObject({ down: true, clickX: 0, clickY: 0, dragX: 0, dragY: 0 })

    fire(el, 'pointermove', 110, 70, 1) // centre
    expect(getPointer()).toMatchObject({ dragX: 0.5, dragY: 0.5, clickX: 0, clickY: 0 })

    fire(el, 'pointerup', 110, 70)
    fire(el, 'pointermove', 210, 20) // hover top right: x/y follow, drag stays
    expect(getPointer()).toMatchObject({ down: false, x: 1, y: 1, dragX: 0.5, dragY: 0.5 })
  })

  it('still registers a press when pointer capture throws (pointer no longer active)', () => {
    const el = surface()
    el.setPointerCapture = vi.fn(() => { throw new DOMException('No active pointer', 'NotFoundError') })
    attachPointerSurface(el, 'main-output')
    expect(() => fire(el, 'pointerdown', 110, 70, 1)).not.toThrow()
    expect(getPointer().down).toBe(true)
  })

  it('clamps captured moves off the surface to its edge and reports them outside', () => {
    const el = surface()
    attachPointerSurface(el, 'main-output')
    fire(el, 'pointerdown', 110, 70, 1)
    fire(el, 'pointermove', 400, 70, 1)
    expect(getPointer()).toMatchObject({ dragX: 1, inside: false, down: true })
  })

  it('detaching removes the listeners, restores touch-action and releases a held press', () => {
    const el = surface()
    const detach = attachPointerSurface(el, 'main-output')
    expect(el.style.touchAction).toBe('none')
    expect(attachPointerSurface(el, 'main-output')).toBe(detach) // idempotent per element
    fire(el, 'pointerdown', 110, 70, 1)
    detach()
    expect(getPointer().down).toBe(false)
    expect(el.style.touchAction).toBe('')
    fire(el, 'pointermove', 10, 20)
    expect(getPointer().x).toBe(0.5)
  })
})

describe('shadertoyMouse', () => {
  it('starts at zero, like Shadertoy before any click', () => {
    expect(shadertoyMouse(getPointer(), false, 640, 360)).toEqual([0, 0, 0, 0])
  })

  it('scales to each render\'s own resolution with Shadertoy\'s signs', () => {
    const el = surface()
    attachPointerSurface(el, 'main-output')
    fire(el, 'pointerdown', 60, 95, 1) // (0.25, 0.25)
    fire(el, 'pointermove', 110, 70, 1) // drag to (0.5, 0.5)

    const clicked = beginPointerFrame(1)
    expect(clicked).toBe(true)
    // Held, first frame: z and w positive.
    expect(shadertoyMouse(getPointer(), clicked, 800, 400)).toEqual([400, 200, 200, 100])
    // Same render size halved: everything halves.
    expect(shadertoyMouse(getPointer(), clicked, 400, 200)).toEqual([200, 100, 100, 50])

    // Next frame, still held: w turns negative.
    const later = beginPointerFrame(2)
    expect(later).toBe(false)
    expect(shadertoyMouse(getPointer(), later, 800, 400)).toEqual([400, 200, 200, -100])

    // Released: z negative too; xy stay at the last drag.
    fire(el, 'pointerup', 110, 70)
    expect(shadertoyMouse(getPointer(), beginPointerFrame(3), 800, 400)).toEqual([400, 200, -200, -100])
  })

  it('reports a click on exactly one frame, however many nodes render in it', () => {
    const el = surface()
    attachPointerSurface(el, 'main-output')
    fire(el, 'pointerdown', 60, 95, 1)
    expect(beginPointerFrame(5)).toBe(true)
    expect(beginPointerFrame(5)).toBe(true) // a second node in the same frame
    expect(beginPointerFrame(6)).toBe(false)
  })
})
