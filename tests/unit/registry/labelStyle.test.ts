import { describe, it, expect } from 'vitest'
// Components before '@/registry' (circular-init hazard, see nodeRegistry.test.ts).
import '@/registry/components'
import { allNodes } from '@/registry'

/**
 * Port and control labels share one style: Title Case ("Frames Per Second"), small words lower
 * ("Time in Cycle"), what's in brackets as written ("Delay (frames)"), US spelling ("Color"), and an
 * en dash in ranges ("0–1"). Rows that continue the one above ("or URL") are the exception.
 */
const SMALL = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'for', 'by', 'with', 'per', 'from', 'as', 'vs', 'into', 'is'])
const CONTINUATIONS = new Set(['or a file', 'or URL', '.sfz in folder', '.cube file', 'd/dt'])

function labelProblem(label: string): string | null {
  if (CONTINUATIONS.has(label)) return null
  if (/colour/i.test(label)) return 'US spelling: Color'
  if (/\d-\d/.test(label)) return 'en dash in ranges: 0–1'
  if (/[[\]]|[.:]$/.test(label)) return 'no brackets or trailing punctuation'
  const words = label.replace(/\([^)]*\)/g, '').split(/\s+/).filter((w) => /^[A-Za-z]/.test(w))
  if (words[0] && /^[a-z]/.test(words[0])) return 'starts with a capital'
  const lower = words.slice(1).find((w) => /^[a-z]/.test(w) && !SMALL.has(w))
  return lower ? `Title Case ("${lower}")` : null
}

describe('node labels', () => {
  it('reads the rules right', () => {
    expect(labelProblem('Frames per Second')).toBeNull()
    expect(labelProblem('Steps per Cycle')).toBeNull()
    expect(labelProblem('Frames per second')).toMatch(/Title Case/)
    expect(labelProblem('Delay (frames)')).toBeNull()
    expect(labelProblem('Background Colour')).toMatch(/Color/)
    expect(labelProblem('Phase (0-1)')).toMatch(/en dash/)
    expect(labelProblem('level1')).toMatch(/capital/)
  })

  it('every port and control label follows the house style', () => {
    const bad = allNodes.flatMap((d) =>
      [...(d.inputs ?? []), ...(d.outputs ?? []), ...(d.controls ?? [])].flatMap((p) => {
        const problem = p.label ? labelProblem(p.label) : null
        return problem ? [`${d.id}: "${p.label}" (${problem})`] : []
      }),
    )
    expect(bad).toEqual([])
  })
})
