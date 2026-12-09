import { describe, it, expect } from 'vitest'
import { stepCheckMet, stepText, trackSnippetSteps, type SnippetStep } from '@/utils/snippetSteps'

const steps: SnippetStep[] = [
  { text: 'Press Play.', check: { play: true } },
  { text: 'Raise Frequency.', check: { changed: ['sn-2.frequency'] } },
  { text: 'Pick a preset.', check: { changed: ['sn-1.preset', 'sn-1.shape'] } },
  { text: 'Add a wire.', check: { wire: true } },
  'Just look.',
]
const idMap = { 'sn-1': 'n1', 'sn-2': 'n2' }

function flow() {
  return {
    nodes: [
      { id: 'n1', data: { preset: 'plasma', shape: { a: 1 } } as Record<string, unknown> },
      { id: 'n2', data: { frequency: 0.1 } as Record<string, unknown> },
    ],
    edges: [{ id: 'e1' }],
  }
}

describe('snippet step checks', () => {
  it('play follows the transport', () => {
    const f = flow()
    const tracking = trackSnippetSteps(steps, f, idMap, ['e1'])
    expect(stepCheckMet({ play: true }, { running: false, flow: f, tracking })).toBe(false)
    expect(stepCheckMet({ play: true }, { running: true, flow: f, tracking })).toBe(true)
  })

  it('changed compares with the value at placing, not the example file, and maps ids', () => {
    const f = flow()
    const tracking = trackSnippetSteps(steps, f, idMap, ['e1'])
    const check = { changed: ['sn-2.frequency'] }
    expect(stepCheckMet(check, { running: false, flow: f, tracking })).toBe(false)
    f.nodes[1].data.frequency = 0.5
    expect(stepCheckMet(check, { running: false, flow: f, tracking })).toBe(true)
    f.nodes[1].data.frequency = 0.1
    expect(stepCheckMet(check, { running: false, flow: f, tracking })).toBe(false)
  })

  it('changed sees a deep change but not a fresh copy of the same object', () => {
    const f = flow()
    const tracking = trackSnippetSteps(steps, f, idMap, ['e1'])
    const check = { changed: ['sn-1.shape'] }
    f.nodes[0].data.shape = { a: 1 }
    expect(stepCheckMet(check, { running: false, flow: f, tracking })).toBe(false)
    f.nodes[0].data.shape = { a: 2 }
    expect(stepCheckMet(check, { running: false, flow: f, tracking })).toBe(true)
  })

  it('a deleted node does not count as changed', () => {
    const f = flow()
    const tracking = trackSnippetSteps(steps, f, idMap, ['e1'])
    f.nodes.splice(1, 1)
    expect(stepCheckMet({ changed: ['sn-2.frequency'] }, { running: false, flow: f, tracking })).toBe(false)
  })

  it('a control unset at placing counts once it gets a value', () => {
    const f = flow()
    const tracking = trackSnippetSteps([{ text: 'x', check: { changed: ['sn-2.waveform'] } }], f, idMap, [])
    expect(stepCheckMet({ changed: ['sn-2.waveform'] }, { running: false, flow: f, tracking })).toBe(false)
    f.nodes[1].data.waveform = 'square'
    expect(stepCheckMet({ changed: ['sn-2.waveform'] }, { running: false, flow: f, tracking })).toBe(true)
  })

  it('wire wants a wire the example did not bring', () => {
    const f = flow()
    const tracking = trackSnippetSteps(steps, f, idMap, ['e1'])
    expect(stepCheckMet({ wire: true }, { running: false, flow: f, tracking })).toBe(false)
    f.edges.push({ id: 'e2' })
    expect(stepCheckMet({ wire: true }, { running: false, flow: f, tracking })).toBe(true)
  })

  it('stepText reads both forms', () => {
    expect(steps.map(stepText)).toEqual(['Press Play.', 'Raise Frequency.', 'Pick a preset.', 'Add a wire.', 'Just look.'])
  })
})
