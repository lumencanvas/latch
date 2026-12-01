import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'

describe('duplicate flow (review 1.8.1)', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('copies mappings, presets and scenes, pointed at the copy\'s nodes', () => {
    const flows = useFlowsStore()
    const src = flows.createFlow('Mapped')
    flows.setActiveFlow(src.id)
    const n = flows.addNode('lfo', { x: 0, y: 0 })!
    src.bindings = [{ id: 'b1', nodeId: n.id, controlId: 'frequency', source: { kind: 'key', code: 'KeyF', label: 'F' } }]
    src.presets = { lfo: [{ name: 'Slow', values: { frequency: 0.1 } }] }
    src.scenes = [{ id: 's1', name: 'A', values: { [n.id]: { frequency: 2 } } }]
    const copy = flows.duplicateFlow(src.id)!
    const newId = copy.nodes[0].id
    expect(newId).not.toBe(n.id)
    expect(copy.bindings).toEqual([expect.objectContaining({ nodeId: newId, controlId: 'frequency', source: src.bindings[0].source })])
    expect(copy.bindings![0].id).not.toBe('b1')
    expect(copy.presets).toEqual(src.presets)
    expect(copy.scenes).toEqual([{ id: 's1', name: 'A', values: { [newId]: { frequency: 2 } } }])
  })
})
