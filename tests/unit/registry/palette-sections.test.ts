import { describe, it, expect } from 'vitest'
import '@/registry/components'
import { allNodes } from '@/registry'
import { categoryMeta, paletteCategoriesOf } from '@/stores/nodes'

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
})
