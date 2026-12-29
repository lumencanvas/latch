/** The agents menu: Escape gives the keyboard back to its button, and a logged call shows the nodes it changed. */
import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { useAgentStore } from '@/stores/agent'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import AgentAccessMenu from '@/components/agent/AgentAccessMenu.vue'

beforeEach(() => setActivePinia(createPinia()))

describe('AgentAccessMenu', () => {
  it('closes on Escape, with the keyboard back on its button', async () => {
    const w = mount(AgentAccessMenu, { attachTo: document.body })
    await w.get('.agent-btn').trigger('click')
    expect(w.find('[role="dialog"]').exists()).toBe(true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await w.vm.$nextTick()
    expect(w.find('[role="dialog"]').exists()).toBe(false)
    expect(document.activeElement).toBe(w.get('.agent-btn').element)
    w.unmount()
  })

  it('shows the nodes a call changed, when they are still in the open flow', async () => {
    const flows = useFlowsStore()
    const flow = flows.createFlow('F')
    const node = flows.addNode('constant', { x: 0, y: 0 })!
    const agent = useAgentStore()
    agent.mode = 'edit'
    const call = { ts: 0, tool: 'add_nodes', title: 'Added a node', ok: true, flowId: flow.id }
    agent.audit = [
      { ...call, id: 1, nodeIds: ['gone'] },
      { ...call, id: 2, nodeIds: [node.id, 'gone'] },
    ] as typeof agent.audit
    const w = mount(AgentAccessMenu)
    await w.get('.agent-btn').trigger('click')
    const shows = w.findAll('.agent-log-show')
    expect(shows).toHaveLength(1)
    await shows[0].trigger('click')
    expect(useUIStore().focusingNodeId).toBe(node.id)
    w.unmount()
  })
})
