import { describe, it, expect } from 'vitest'
import '@/registry/components'
import { allNodes } from '@/registry'
import { categoryMeta, paletteCategoriesOf, withEssentialsFirst } from '@/stores/nodes'

/** `alsoIn` lists a node under more palette sections (2026-11-29 maintainer request). */
describe('palette sections', () => {
  it('every extra section is a real category, not the home one, and listed once', () => {
    for (const d of allNodes) {
      for (const c of d.alsoIn ?? []) expect(categoryMeta, `${d.id} alsoIn ${c}`).toHaveProperty(c)
      expect(new Set(d.alsoIn ?? []).size, d.id).toBe((d.alsoIn ?? []).length)
      expect(d.alsoIn ?? [], d.id).not.toContain(d.category)
    }
  })

  it('outputs and inputs gather what belongs there, and OpenCV holds the cv nodes', () => {
    const inSection = (c: string) => allNodes.filter((d) => paletteCategoriesOf(d).includes(c)).map((d) => d.id)
    expect(inSection('outputs')).toEqual(expect.arrayContaining(['main-output', 'audio-output', 'midi-output']))
    expect(inSection('inputs')).toEqual(expect.arrayContaining(['audio-input', 'webcam', 'midi-input', 'video-player']))
    expect(inSection('audio')).toContain('audio-output')
    for (const d of allNodes.filter((n) => n.id.startsWith('cv-'))) expect(d.category, d.id).toBe('opencv')
  })

  it("a section's essentials are real nodes listed there, and come first in their order (2026-11-30 request)", () => {
    expect(categoryMeta.inputs.essentials).toEqual(['trigger', 'audio-input', 'knob', 'webcam'])
    expect(categoryMeta.outputs.essentials).toEqual(['audio-output', 'main-output'])
    for (const [cat, meta] of Object.entries(categoryMeta)) {
      const section = allNodes.filter((d) => paletteCategoriesOf(d).includes(cat))
      for (const id of meta.essentials ?? []) expect(section.map((d) => d.id), `${cat}: ${id}`).toContain(id)
      const ordered = withEssentialsFirst(section, meta.essentials).map((d) => d.id)
      expect(ordered.slice(0, meta.essentials?.length ?? 0), cat).toEqual([...(meta.essentials ?? [])])
      expect([...ordered].sort(), cat).toEqual(section.map((d) => d.id).sort())
    }
  })

  it('withEssentialsFirst keeps the rest in their order', () => {
    const n = (id: string) => ({ id })
    expect(withEssentialsFirst([n('a'), n('b'), n('c'), n('d')], ['d', 'b']).map((x) => x.id)).toEqual(['d', 'b', 'a', 'c'])
    expect(withEssentialsFirst([n('a')], undefined).map((x) => x.id)).toEqual(['a'])
  })
})
