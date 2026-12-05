/**
 * Nodes with their own face draw their ports with PortColumn: every port the definition declares,
 * so none can be left unwireable (Face's yaw, pitch and roll, the Audio Classifier's Scores were).
 * And no hand-drawn handle list in the registry leaves a declared port out.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { readFileSync } from 'node:fs'
import { globSync } from 'node:fs'
import { dirname, basename } from 'node:path'
import { mount } from '@vue/test-utils'
import { useNodesStore } from '@/stores/nodes'
import { allNodes } from '@/registry'
import PortColumn from '@/components/nodes/PortColumn.vue'

beforeEach(() => {
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
})

describe('PortColumn', () => {
  it("draws every output the Audio Classifier declares, Scores included, with the definition's labels", () => {
    const w = mount(PortColumn, { props: { nodeType: 'mediapipe-audio', side: 'right' }, global: { stubs: { Handle: true } } })
    const ids = w.findAll('handle-stub').map((h) => h.attributes('id'))
    expect(ids).toEqual(useNodesStore().getDefinition('mediapipe-audio')!.outputs.map((p) => p.id))
    expect(ids).toContain('scores')
    expect(w.findAll('handle-stub').every((h) => h.attributes('type') === 'source')).toBe(true)
    expect(w.text()).toContain('Scores')
  })

  it('inputs on the left, as targets', () => {
    const w = mount(PortColumn, { props: { nodeType: 'mediapipe-face', side: 'left' }, global: { stubs: { Handle: true } } })
    expect(w.findAll('handle-stub').map((h) => [h.attributes('id'), h.attributes('type')])).toEqual(
      useNodesStore().getDefinition('mediapipe-face')!.inputs.map((p) => [p.id, 'target']),
    )
  })
})

describe('hand-drawn node faces', () => {
  it('leave out no declared port', () => {
    const missing: string[] = []
    for (const file of globSync('src/renderer/registry/*/*/*.vue')) {
      const def = allNodes.find((d) => d.id === basename(dirname(file)))
      if (!def) continue
      const src = readFileSync(file, 'utf8')
      if (src.includes('<PortColumn')) continue
      const handles = [...src.matchAll(/<Handle\b([^>]*)>/g)].map((m) => m[1])
      if (handles.length === 0 || handles.some((h) => /:id=/.test(h))) continue // none, or drawn from a list
      const ids = new Set(handles.map((h) => /\bid="([^"]+)"/.exec(h)?.[1]))
      for (const p of [...def.inputs, ...def.outputs]) if (!ids.has(p.id)) missing.push(`${def.id}.${p.id}`)
    }
    expect(missing).toEqual([])
  })
})
