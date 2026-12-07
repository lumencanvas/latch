import { describe, it, expect, vi } from 'vitest'
import {
  BindingEngine, describeSource, isBindableControl, keyRefusal, midiSourceOf, sanitizeBindings, valueFromLevel, valueFromPress,
  type BindingTargets, type ControlBinding,
} from '@/services/input/bindings'
import type { ControlDefinition } from '@/stores/nodes'

const slider = { id: 'amount', type: 'slider', label: 'Amount', props: { min: 0, max: 10, step: 0.5 } } as ControlDefinition
const bare = { id: 'n', type: 'number', label: 'N' } as ControlDefinition
const toggle = { id: 'on', type: 'toggle', label: 'On' } as ControlDefinition
const select = { id: 'shape', type: 'select', label: 'Shape', props: { options: ['sine', 'square', { value: 3, label: 'Three' }] } } as ControlDefinition

describe('which controls take a mapping', () => {
  it('sliders, numbers, toggles and selects; not text, code, device pickers, internal keys or bindable: false', () => {
    expect([slider, bare, toggle, select].every((c) => isBindableControl(c, 'lfo'))).toBe(true)
    expect(isBindableControl({ id: 'label', type: 'text', label: '' }, 'lfo')).toBe(false)
    expect(isBindableControl({ id: 'src', type: 'code', label: '' }, 'lfo')).toBe(false)
    expect(isBindableControl({ id: 'dev', type: 'select', label: '', props: { deviceType: 'midi-input' } }, 'midi-input')).toBe(false)
    expect(isBindableControl({ id: '_codeDisabled', type: 'toggle', label: '' }, 'lfo')).toBe(false) // an internal key
    expect(isBindableControl({ id: '_dynamicControls', type: 'number', label: '' }, 'lfo')).toBe(false)
    expect(isBindableControl({ id: '_x4Yt9', type: 'number', label: '' }, 'subflow')).toBe(true) // a subflow parameter's nanoid
    expect(isBindableControl({ ...slider, bindable: false }, 'lfo')).toBe(false)
  })

  it("refuses the editor's keys and shortcut chords", () => {
    const k = (code: string, mods: Partial<KeyboardEvent> = {}) => keyRefusal({ code, metaKey: false, ctrlKey: false, altKey: false, ...mods } as KeyboardEvent)
    expect(k('KeyF')).toBe('')
    expect(k('Digit1')).toBe('')
    for (const code of ['Escape', 'Enter', 'Space', 'ArrowUp', 'KeyW', 'KeyN', 'Backspace', 'Tab']) expect(k(code)).not.toBe('')
    expect(k('KeyF', { metaKey: true })).not.toBe('')
  })
})

describe('values from knobs and presses', () => {
  it('a knob sweeps the range, snapped to the step; a toggle is on past the middle; a select picks by position', () => {
    expect([0, 127].map((v) => valueFromLevel(slider, v))).toEqual([0, 10])
    expect(valueFromLevel(slider, 64)).toBe(5) // 5.03… snapped to 0.5 steps
    expect(valueFromLevel(bare, 100)).toBe(100) // no range: MIDI's own 0–127
    expect([63, 64].map((v) => valueFromLevel(toggle, v))).toEqual([false, true])
    expect([0, 42, 43, 127].map((v) => valueFromLevel(select, v))).toEqual(['sine', 'sine', 'square', 3])
  })

  it('a press toggles, steps or holds', () => {
    expect(valueFromPress(toggle, 'toggle', true, false)).toBe(true)
    expect(valueFromPress(toggle, 'toggle', false, true)).toBeUndefined()
    expect([true, false].map((d) => valueFromPress(toggle, 'momentary', d, false))).toEqual([true, false])
    expect(valueFromPress(slider, 'toggle', true, 2)).toBe(10)
    expect(valueFromPress(slider, 'toggle', true, 10)).toBe(0)
    expect([true, false].map((d) => valueFromPress(slider, 'momentary', d, 3))).toEqual([10, 0])
    expect(valueFromPress(select, 'toggle', true, 'square')).toBe(3)
    expect(valueFromPress(select, 'toggle', true, 3)).toBe('sine')
  })

  it('says what a source is', () => {
    expect(describeSource({ kind: 'midi', device: 'LC XL', channel: 0, type: 'cc', number: 21 })).toBe('CC 21 · ch 1 · LC XL')
    expect(describeSource({ kind: 'midi', device: '', channel: 9, type: 'note', number: 60 })).toBe('Note C4 · ch 10 · any device')
    expect(describeSource({ kind: 'key', code: 'KeyF', label: 'F' })).toBe('Key F')
    expect(midiSourceOf({ type: 'noteoff', channel: 0, note: 1, velocity: 0 }, 'x')).toBeNull()
  })
})

describe('mappings from a file', () => {
  it('keeps the well-formed ones only', () => {
    const good = { id: 'b1', nodeId: 'n1', controlId: 'amount', source: { kind: 'midi', device: 'X', channel: 2, type: 'cc', number: 7 }, mode: 'momentary', extra: 1 }
    const out = sanitizeBindings([
      good,
      { ...good, id: 'b2', controlId: '_codeDisabled' },
      { ...good, id: 'b3', source: { kind: 'midi', channel: 16, type: 'cc', number: 7 } },
      { ...good, id: 'b4', source: { kind: 'osc', path: '/x' } },
      { id: 'b5', nodeId: 'n1', controlId: 'fire', action: true, source: { kind: 'key', code: 'KeyF', label: 'F' } },
      'nonsense',
    ])
    expect(out).toEqual([
      { id: 'b1', nodeId: 'n1', controlId: 'amount', source: { kind: 'midi', device: 'X', channel: 2, type: 'cc', number: 7 }, mode: 'momentary' },
      { id: 'b5', nodeId: 'n1', controlId: 'fire', action: true, source: { kind: 'key', code: 'KeyF', label: 'F' } },
    ])
    expect(sanitizeBindings([])).toBeUndefined()
    expect(sanitizeBindings({})).toBeUndefined()
  })
})

describe('BindingEngine', () => {
  const setup = (bindings: ControlBinding[]) => {
    const values: Record<string, unknown> = { amount: 0, on: false }
    const t: BindingTargets = {
      bindings: () => bindings,
      control: (_n, id) => (id === 'amount' ? { def: slider, value: values.amount } : id === 'on' ? { def: toggle, value: values.on } : undefined),
      hasAction: (_n, id) => id === 'fire',
      write: vi.fn((_n, id, v) => { values[id] = v }),
      fire: vi.fn(),
    }
    return { e: new BindingEngine(t), t, values }
  }
  const cc = (controller: number, value: number, channel = 0) => ({ type: 'cc' as const, channel, controller, value })

  it('moves a control from its device and channel only (or any device)', () => {
    const { e, values } = setup([{ id: 'a', nodeId: 'n', controlId: 'amount', source: { kind: 'midi', device: 'LC', channel: 0, type: 'cc', number: 21 } }])
    expect(e.midi(cc(21, 127), 'Other')).toBe(0)
    expect(e.midi(cc(21, 127, 1), 'LC')).toBe(0)
    expect(e.midi(cc(22, 127), 'LC')).toBe(0)
    expect(e.midi(cc(21, 127), 'LC')).toBe(1)
    expect(values.amount).toBe(10)
    const any = setup([{ id: 'a', nodeId: 'n', controlId: 'amount', source: { kind: 'midi', device: '', channel: 0, type: 'cc', number: 21 } }])
    expect(any.e.midi(cc(21, 0), 'Whatever')).toBe(1)
  })

  it('a pad sending CC fires a button once per hit, a note toggles, a key holds while momentary', () => {
    const { e, t, values } = setup([
      { id: 'p', nodeId: 'n', controlId: 'fire', action: true, source: { kind: 'midi', device: '', channel: 0, type: 'cc', number: 40 } },
      { id: 'q', nodeId: 'n', controlId: 'on', source: { kind: 'midi', device: '', channel: 0, type: 'note', number: 36 } },
      { id: 'k', nodeId: 'n', controlId: 'on', mode: 'momentary', source: { kind: 'key', code: 'KeyF', label: 'F' } },
    ])
    e.midi(cc(40, 127), 'x')
    e.midi(cc(40, 120), 'x') // still pressed
    e.midi(cc(40, 0), 'x')
    e.midi(cc(40, 127), 'x')
    expect(t.fire).toHaveBeenCalledTimes(2)
    expect(t.fire).toHaveBeenCalledWith('n', 'fire', false)
    e.midi({ type: 'noteon', channel: 0, note: 36, velocity: 100 }, 'x')
    e.midi({ type: 'noteoff', channel: 0, note: 36, velocity: 0 }, 'x')
    expect(values.on).toBe(true)
    expect(e.key('KeyF', true)).toBe(1)
    expect(values.on).toBe(true)
    e.key('KeyF', false)
    expect(values.on).toBe(false)
    expect(e.key('KeyG', true)).toBe(0)
  })

  it('a key on a button is a gesture; a binding whose control is gone does nothing', () => {
    const { e, t } = setup([
      { id: 'k', nodeId: 'n', controlId: 'fire', action: true, source: { kind: 'key', code: 'KeyF', label: 'F' } },
      { id: 'g', nodeId: 'n', controlId: 'gone', source: { kind: 'key', code: 'KeyG', label: 'G' } },
    ])
    e.key('KeyF', true)
    expect(t.fire).toHaveBeenCalledWith('n', 'fire', true)
    expect(e.key('KeyG', true)).toBe(0)
    expect(t.write).not.toHaveBeenCalled()
  })
})
