import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import RotaryKnob from '@/components/controls/RotaryKnob.vue'

/**
 * RotaryKnob accessibility (Phase 3 bullet 3): the canvas knob is a custom control, so it needs the ARIA
 * slider pattern + a keyboard path (WCAG 2.1.1 keyboard, 2.5.7 drag alternative, 4.1.2 name/role/value).
 * Keyboard emits the SAME `update:modelValue` (number) as the drag/wheel path, with the same snap+clamp.
 */
const mountKnob = (props = {}) =>
  mount(RotaryKnob, { props: { modelValue: 0.5, min: 0, max: 1, step: 0.01, ...props } })

const knobOf = (w: ReturnType<typeof mountKnob>) => w.get('[role="slider"]')
const lastEmit = (w: ReturnType<typeof mountKnob>) =>
  (w.emitted('update:modelValue')?.at(-1) as number[] | undefined)?.[0]

describe('RotaryKnob accessibility', () => {
  it('exposes the ARIA slider role + value/bounds + focusability', () => {
    const knob = knobOf(mountKnob())
    expect(knob.attributes('role')).toBe('slider')
    expect(knob.attributes('tabindex')).toBe('0')
    expect(knob.attributes('aria-valuemin')).toBe('0')
    expect(knob.attributes('aria-valuemax')).toBe('1')
    expect(knob.attributes('aria-valuenow')).toBe('0.5')
    expect(knob.attributes('aria-valuetext')).toBe('0.50') // default valueFormat
  })

  it('aria-valuenow tracks modelValue', async () => {
    const w = mountKnob()
    await w.setProps({ modelValue: 0.7 })
    expect(knobOf(w).attributes('aria-valuenow')).toBe('0.7')
  })

  it('names itself from the label prop, falling back to "Value"', () => {
    expect(knobOf(mountKnob({ label: 'Cutoff' })).attributes('aria-label')).toBe('Cutoff')
    expect(knobOf(mountKnob()).attributes('aria-label')).toBe('Value')
  })

  it('ArrowUp/Right increment and ArrowDown/Left decrement by step', async () => {
    const w = mountKnob()
    await knobOf(w).trigger('keydown', { key: 'ArrowRight' })
    expect(lastEmit(w)).toBeCloseTo(0.51)
    await knobOf(w).trigger('keydown', { key: 'ArrowDown' })
    expect(lastEmit(w)).toBeCloseTo(0.49)
  })

  it('Home jumps to min, End to max, PageUp uses the coarse step', async () => {
    const w = mountKnob()
    await knobOf(w).trigger('keydown', { key: 'Home' })
    expect(lastEmit(w)).toBe(0)
    await knobOf(w).trigger('keydown', { key: 'End' })
    expect(lastEmit(w)).toBe(1)
    await knobOf(w).trigger('keydown', { key: 'PageUp' })
    expect(lastEmit(w)).toBeCloseTo(0.6) // step * 10
  })

  it('clamps at the bounds and respects a non-default step', async () => {
    const hi = mountKnob({ modelValue: 1 })
    await knobOf(hi).trigger('keydown', { key: 'ArrowRight' })
    expect(lastEmit(hi)).toBe(1)
    const coarse = mountKnob({ modelValue: 0.5, step: 0.1 })
    await knobOf(coarse).trigger('keydown', { key: 'ArrowRight' })
    expect(lastEmit(coarse)).toBeCloseTo(0.6)
  })

  it('ignores unhandled keys (no emit, no throw)', async () => {
    const w = mountKnob()
    await knobOf(w).trigger('keydown', { key: 'a' })
    expect(w.emitted('update:modelValue')).toBeUndefined()
  })
})

describe('RotaryKnob drag', () => {
  const pointer = (type: string, init: PointerEventInit) => new PointerEvent(type, { bubbles: true, button: 0, ...init })

  it('a finger (a touch pointer) turns it: up raises the value, 150px is the full range', async () => {
    const w = mountKnob()
    const el = knobOf(w).element
    el.dispatchEvent(pointer('pointerdown', { pointerId: 7, pointerType: 'touch', clientY: 200 }))
    el.dispatchEvent(pointer('pointermove', { pointerId: 7, pointerType: 'touch', clientY: 170 }))
    expect(lastEmit(w)).toBeCloseTo(0.7)
    el.dispatchEvent(pointer('pointerup', { pointerId: 7, pointerType: 'touch' }))
    el.dispatchEvent(pointer('pointermove', { pointerId: 7, pointerType: 'touch', clientY: 0 }))
    expect(lastEmit(w)).toBeCloseTo(0.7) // let go: no more turning
  })

  it('follows only the pointer that pressed it, and a right-click doesn\'t turn it', async () => {
    const w = mountKnob()
    const el = knobOf(w).element
    el.dispatchEvent(pointer('pointerdown', { pointerId: 1, button: 2, clientY: 200 }))
    el.dispatchEvent(pointer('pointermove', { pointerId: 1, clientY: 100 }))
    expect(w.emitted('update:modelValue')).toBeUndefined()
    el.dispatchEvent(pointer('pointerdown', { pointerId: 2, clientY: 200 }))
    el.dispatchEvent(pointer('pointermove', { pointerId: 3, clientY: 0 }))
    expect(w.emitted('update:modelValue')).toBeUndefined()
    el.dispatchEvent(pointer('pointermove', { pointerId: 2, clientY: 185 }))
    expect(lastEmit(w)).toBeCloseTo(0.6)
  })

  it('a touch on it doesn\'t reach a canvas node behind it (which would drag the node)', () => {
    const w = mount({ components: { RotaryKnob }, template: '<div class="node"><RotaryKnob :model-value="0.5" /></div>' }, { attachTo: document.body })
    let reached = false
    w.get('.node').element.addEventListener('touchstart', () => { reached = true })
    w.get('[role="slider"]').element.dispatchEvent(new Event('touchstart', { bubbles: true }))
    expect(reached).toBe(false)
    w.unmount()
  })
})
