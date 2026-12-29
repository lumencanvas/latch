import { describe, it, expect, beforeEach, vi } from 'vitest'
import spec from '@latch/engine-ts/nodes/inputs/pointer'
import { attachPointerSurface, getPagePointer, resetPointer } from '@/services/input/pointer'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// It drives the real pointer module with DOM events, not the scripted network: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

function surface() {
  const el = document.createElement('canvas')
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) } as DOMRect)
  el.setPointerCapture = vi.fn()
  document.body.appendChild(el)
  return el
}
const fire = (t: EventTarget, type: string, x: number, y: number, extra: PointerEventInit = {}) =>
  t.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', bubbles: true, ...extra }))

beforeEach(() => {
  resetNodeState()
  resetPointer()
})

describe('pointer (Mouse & Touch)', () => {
  it('reads the output pointer, fires Click once per press, and counts touches', async () => {
    const el = surface()
    attachPointerSurface(el, 'main-output')
    const [idle] = await runFrames(spec, [{}], 'p1')
    fire(el, 'pointerdown', 25, 75, { buttons: 1, pressure: 0.6, pointerType: 'pen', tiltX: 20 })
    fire(el, 'pointerdown', 75, 25, { pointerId: 2, buttons: 1, pointerType: 'touch' })
    const [pressed] = await runFrames(spec, [{}], 'p1')
    const [held] = await runFrames(spec, [{}], 'p1')
    expect(idle.get('click')).toBe(0)
    expect(pressed.get('click')).toBe(1)
    expect(held.get('click')).toBe(0)
    expect(pressed.get('count')).toBe(2)
    expect(pressed.get('touches')).toEqual([[0.25, 0.25], [0.75, 0.75]])
    expect(pressed.get('down')).toBe(true)
  })

  it('accumulates the wheel in notches', async () => {
    const el = surface()
    attachPointerSurface(el, 'main-output')
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }))
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }))
    const [out] = await runFrames(spec, [{}], 'p2')
    expect(out.get('wheel')).toBe(2)
  })

  it('in Whole window mode, listens to the window only while the node needs it', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 200, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 100, configurable: true })
    await runFrames(spec, [{ controls: { area: 'page' } }], 'p3')
    fire(window, 'pointermove', 50, 25)
    const [out] = await runFrames(spec, [{ controls: { area: 'page' } }], 'p3')
    expect([out.get('x'), out.get('y')]).toEqual([0.25, 0.75])
    resetNodeState() // Stop / delete releases the hold
    fire(window, 'pointermove', 150, 25)
    expect(getPagePointer().x).toBe(0.25) // no longer listening
  })
})
