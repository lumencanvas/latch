/** What a definition.json may say: everything a built-in's definition may, except code. */
import { describe, it, expect } from 'vitest'
import { validateDefinition, ValidationError } from '@/services/customNodes/validator'
import { allNodes } from '@/registry'

const base = {
  id: 'mine', name: 'Mine', version: '1.0.0', category: 'custom', description: '', icon: 'box', platforms: ['electron'],
  inputs: [{ id: 'in', type: 'number', label: 'In' }], outputs: [{ id: 'out', type: 'number', label: 'Out' }],
  controls: [{ id: 'mode', type: 'select', label: 'Mode', default: 'a' }, { id: 'amount', type: 'slider', label: 'Amount', default: 1 }],
}

describe('a custom node definition', () => {
  it('goes in any section of the library, with any kind of port a built-in has', () => {
    for (const category of new Set(allNodes.map((d) => d.category))) expect(validateDefinition({ ...base, category }).category).toBe(category)
    for (const type of new Set(allNodes.flatMap((d) => [...d.inputs, ...d.outputs]).map((p) => p.type))) {
      expect(validateDefinition({ ...base, outputs: [{ id: 'out', type, label: 'Out' }] }).outputs[0].type).toBe(type)
    }
    expect(() => validateDefinition({ ...base, category: 'maths' })).toThrow(/category must be one of: .*timing/)
    expect(() => validateDefinition({ ...base, category: 'toString' })).toThrow(ValidationError)
    expect(() => validateDefinition({ ...base, inputs: [{ id: 'in', type: 'colour', label: 'In' }] })).toThrow(/inputs\[0\]\.type must be one of/)
  })

  it('keeps when a control or port shows, and a feedback input', () => {
    const when = { mode: 'b' }
    const def = validateDefinition({ ...base, alsoIn: ['math'], inputs: [{ ...base.inputs[0], when, feedback: true }], controls: [base.controls[0], { ...base.controls[1], when: { mode: { in: ['a', 'b'] } } }] })
    expect(def.inputs[0]).toMatchObject({ when, feedback: true })
    expect(def.controls[1].when).toEqual({ mode: { in: ['a', 'b'] } })
    expect(def.alsoIn).toEqual(['math'])
    expect(() => validateDefinition({ ...base, inputs: [{ ...base.inputs[0], when: { mode: { near: 1 } } }] })).toThrow(ValidationError)
  })

  it('can have a Control Panel tile, of its own controls', () => {
    const performance = { size: { w: 4, h: 3 }, priority: 60, accent: '#f59e0b', sets: ['amount'], shows: ['mode'], output: true, ui: { rows: [{ inline: true, surfaces: ['panel'], widgets: [{ type: 'knob', bind: 'amount' }] }] } }
    expect(validateDefinition({ ...base, performance }).performance).toEqual(performance)
    expect(validateDefinition({ ...base, performance: {} }).performance).toEqual({})
    expect(() => validateDefinition({ ...base, performance: { sets: ['nope'] } })).toThrow("'nope' is not one of its controls")
    expect(() => validateDefinition({ ...base, performance: { size: { w: '4', h: 3 } } })).toThrow('performance.size.w must be a number')
  })
})
