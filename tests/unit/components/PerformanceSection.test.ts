import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useRuntimeStore } from '@/stores/runtime'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { mount } from '@vue/test-utils'
import PerformanceSection from '@/components/debug/PerformanceSection.vue'

function setup() {
  const runtime = useRuntimeStore()
  const flows = useFlowsStore()
  const node = (id: string, label: string) => ({ id, type: 'custom', position: { x: 0, y: 0 }, data: { label, nodeType: 'x' } })
  flows.$patch({
    flows: [{ id: 'f', name: 'F', nodes: [node('a', 'Blur'), node('b', 'Shader'), node('c', 'Gone soon')], edges: [] }] as never,
    activeFlowId: 'f',
  })
  runtime.status = 'running'
  runtime.targetFps = 60
  runtime.updateNodeMetrics('a', { lastExecutionTime: 1 })
  runtime.updateNodeMetrics('b', { lastExecutionTime: 9 })
  runtime.updateNodeMetrics('c', { lastExecutionTime: 0.1 })
  return { runtime, flows }
}

beforeEach(() => setActivePinia(createPinia()))

describe('Performance section (P1)', () => {
  it('lists the slowest nodes with their times and the frame budget, and a row selects its node', async () => {
    setup()
    const w = mount(PerformanceSection)
    await w.vm.$nextTick()
    const rows = w.findAll('.row')
    expect(rows.map((r) => r.find('.name').text())).toEqual(['Shader', 'Blur', 'Gone soon'])
    expect(rows[0].find('.ms').text()).toBe('9.0 ms')
    expect(w.find('.budget-text').text()).toBe('10 ms / 17 ms')
    await rows[0].trigger('click')
    const ui = useUIStore()
    expect(ui.inspectedNode).toBe('b')
    expect(ui.selectedNodes).toEqual(['b'])
    w.unmount()
  })

  it('asks for Play while stopped, and turns on the times on nodes', async () => {
    setup()
    useRuntimeStore().status = 'stopped'
    const w = mount(PerformanceSection)
    expect(w.text()).toContain('Press Play')
    await w.find('.on-nodes input').setValue(true)
    expect(useUIStore().showNodeTimings).toBe(true)
    w.unmount()
  })
})
