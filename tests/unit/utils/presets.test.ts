import { describe, it, expect } from 'vitest'
import type { NodeDefinition } from '@/stores/nodes'
import { captureScene, interpolate, isPresettable, morphScenes, presetPatch, presetValues, safeSceneRow, type Scene } from '@/utils/presets'

const def = {
  id: 'synth', name: 'Synth', version: '1', category: 'audio', description: '', icon: 'x', platforms: ['web'], inputs: [], outputs: [],
  controls: [
    { id: 'gain', type: 'slider', label: 'Gain', default: 0.5 },
    { id: 'wave', type: 'select', label: 'Wave', default: 'sine' },
    { id: 'tint', type: 'color', label: 'Tint', default: '#000000' },
    { id: 'code', type: 'code', label: 'Code', default: 'return 1' },
  ],
} as unknown as NodeDefinition

describe('presets', () => {
  it('keeps only values that differ from the defaults, never code or internal keys', () => {
    expect(presetValues(def, { gain: 0.5, wave: 'saw', code: 'evil()', _x: 1, nodeType: 'synth' })).toEqual({ wave: 'saw' })
    expect(isPresettable({ id: 'code', type: 'code' }, 'synth')).toBe(false)
  })

  it("never holds a code node's source, whatever its control type (Expression keeps JS in a text control)", () => {
    expect(isPresettable({ id: 'expression', type: 'text' }, 'expression')).toBe(false)
    expect(isPresettable({ id: 'expression', type: 'text' }, 'string-format')).toBe(true)
    const expr = { ...def, id: 'expression', controls: [{ id: 'expression', type: 'text', label: 'Expression', default: 'a + b' }] } as unknown as NodeDefinition
    expect(presetValues(expr, { expression: 'evil()' })).toEqual({})
    expect(presetPatch(expr, { name: 'p', values: { expression: 'evil()' } })).toEqual({})
    expect(safeSceneRow(expr, { expression: 'evil()' })).toEqual({})
  })

  it('recalls every other control to its default, and ignores code and unknown keys', () => {
    const patch = presetPatch(def, { name: 'p', values: { wave: 'saw', code: 'evil()', other: 1 } })
    expect(patch).toEqual({ gain: 0.5, wave: 'saw', tint: '#000000' })
  })
})

describe('scenes', () => {
  it('glides numbers, colours and number lists, and switches the rest at halfway', () => {
    expect(interpolate(0, 10, 0.25)).toBe(2.5)
    expect(interpolate('#000000', '#ff8000', 0.5)).toBe('#804000')
    expect(interpolate([0, 0, 0], [1, 0.5, 0], 0.5)).toEqual([0.5, 0.25, 0])
    expect([interpolate('sine', 'saw', 0.49), interpolate('sine', 'saw', 0.5)]).toEqual(['sine', 'saw'])
    expect([interpolate(1, 2, -1), interpolate(1, 2, 2)]).toEqual([1, 2])
  })

  it('morphs between scenes, holding controls only one of them has', () => {
    const a: Scene = { id: 'a', name: 'A', values: { n1: { gain: 0, wave: 'sine' }, n2: { gain: 1 } } }
    const b: Scene = { id: 'b', name: 'B', values: { n1: { gain: 1, wave: 'saw' } } }
    expect(morphScenes(a, b, 0.75)).toEqual({ n1: { gain: 0.75, wave: 'saw' }, n2: { gain: 1 } })
  })

  it('captures exposed controls but not code, and filters imported rows', () => {
    const values = captureScene(
      [{ nodeId: 'n1', controlId: 'gain' }, { nodeId: 'n1', controlId: 'code' }, { nodeId: 'gone', controlId: 'gain' }],
      (nodeId, controlId) => (nodeId === 'gone' ? undefined : { value: controlId === 'gain' ? 0.7 : 'x', control: def.controls.find((c) => c.id === controlId)!, nodeType: 'synth' }),
    )
    expect(values).toEqual({ n1: { gain: 0.7 } })
    expect(safeSceneRow(def, { gain: 1, code: 'evil()', _hidden: 1 })).toEqual({ gain: 1 })
    expect(safeSceneRow(undefined, { gain: 1 })).toEqual({})
  })
})
