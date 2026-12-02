import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { mount } from '@vue/test-utils'
import SubflowPreview from '@/components/preview/SubflowPreview.vue'

describe('SubflowPreview (the thumbnail on a Subflow node)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useNodesStore()
  })

  it('draws what is inside the subflow the node runs, and nothing without one', () => {
    const flows = useFlowsStore()
    const sub = flows.createSubflow('Inner')
    sub.nodes = [
      { id: 'a', type: 'custom', position: { x: 0, y: 0 }, data: { nodeType: 'lfo' } },
      { id: 'b', type: 'custom', position: { x: 200, y: 50 }, data: { nodeType: 'multiply' } },
    ] as never
    sub.edges = [{ id: 'e', source: 'a', target: 'b' }] as never

    const w = mount(SubflowPreview, { props: { data: { nodeType: 'subflow', subflowId: sub.id } } })
    expect(w.find('svg').exists()).toBe(true)
    expect(w.findAll('circle')).toHaveLength(2) // its two nodes
    expect(w.findAll('line')).toHaveLength(1) // and the wire between them

    expect(mount(SubflowPreview, { props: { data: { nodeType: 'subflow', subflowId: '' } } }).find('svg').exists()).toBe(false)
    expect(mount(SubflowPreview, { props: { data: { nodeType: 'subflow', subflowId: 'gone' } } }).find('svg').exists()).toBe(false)
  })
})
