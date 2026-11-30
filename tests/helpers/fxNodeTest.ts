import { describe, it, expect } from 'vitest'
import type { NodeSpec } from '@/engine/defineNode'
import { getPresetById, type ShaderPreset } from '@/services/visual/ShaderPresets'

/**
 * The checks every effect node (`image-fx-*`, texture generators) shares, run from its co-located
 * node.test.ts: the node is built from its preset, every control is usable, the GLSL uses every
 * uniform, and the node documents itself for the palette and the docs.
 */
export function describeFxNode(spec: NodeSpec, presetOrId: string | ShaderPreset): void {
  const def = spec.definition
  const preset = typeof presetOrId === 'string' ? getPresetById(presetOrId) : presetOrId
  const presetId = typeof presetOrId === 'string' ? presetOrId : presetOrId.id

  describe(`${def.id} (${def.name})`, () => {
    it('is built from its effect preset', () => {
      expect(preset, `preset "${presetId}"`).toBeDefined()
      const uniformIds = preset!.uniforms.filter((u) => u.type !== 'sampler2D' && !u.hidden).map((u) => u.name)
      expect(def.controls.map((c) => c.id)).toEqual(expect.arrayContaining(uniformIds))
      if (!preset!.generator) expect(def.inputs[0]).toMatchObject({ id: 'source', type: 'texture' })
      // A generator has no source and renders at its Width × Height controls.
      if (preset!.generator) {
        expect(def.inputs.some((p) => p.id === 'source')).toBe(false)
        for (const id of ['width', 'height']) expect(def.controls.some((c) => c.id === id), id).toBe(true)
      }
      expect(def.outputs[0]).toMatchObject({ id: 'texture', type: 'texture' })
      // Numeric uniforms can be wired (a port per control id).
      for (const u of preset!.uniforms.filter((x) => !x.hidden && (x.type === 'float' || x.type === 'int'))) {
        expect(def.inputs.some((p) => p.id === u.name && p.type === 'number'), `${u.name} port`).toBe(true)
      }
    })

    it('gives every control a label and a default inside its range', () => {
      for (const c of def.controls) {
        expect(c.label, c.id).toBeTruthy()
        expect(c.default, c.id).not.toBeUndefined()
        const { min, max } = (c.props ?? {}) as { min?: number; max?: number }
        if (typeof c.default === 'number' && typeof min === 'number') expect(c.default, c.id).toBeGreaterThanOrEqual(min)
        if (typeof c.default === 'number' && typeof max === 'number') expect(c.default, c.id).toBeLessThanOrEqual(max)
      }
    })

    it('uses every uniform in its GLSL', () => {
      const code = [preset!.fragmentCode, ...(preset!.passes ?? []).map((p) => p.fragmentCode)].join('\n')
      for (const u of preset!.uniforms) expect(code, u.name).toContain(u.name)
    })

    it('documents itself: description, tips, related nodes, search tags', () => {
      expect(def.description.length).toBeGreaterThan(10)
      expect(def.info?.overview.length ?? 0).toBeGreaterThan(20)
      expect(def.info?.tips?.length ?? 0).toBeGreaterThanOrEqual(2)
      expect(def.info?.tips?.length ?? 0).toBeLessThanOrEqual(4)
      expect(def.info?.pairsWith?.length ?? 0).toBeGreaterThan(0)
      expect(def.tags?.length ?? 0).toBeGreaterThan(2)
    })
  })
}
