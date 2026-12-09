/** A "Start here" example's steps (decision 14): beside the flow it went into, until closed. */
import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { useRuntimeStore } from '@/stores/runtime'
import { trackSnippetSteps, type SnippetStep } from '@/utils/snippetSteps'
import SnippetSteps from '@/components/canvas/SnippetSteps.vue'

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

describe('SnippetSteps', () => {
  it('shows the steps on their flow only, and closes', async () => {
    const flows = useFlowsStore()
    const ui = useUIStore()
    const a = flows.createFlow('A').id
    const w = mount(SnippetSteps)
    ui.showSnippetSteps(a, { name: 'Laps', steps: ['Press Play.', 'Watch it count.'] })
    await w.vm.$nextTick()
    // Steps the flow can't check have a Done button for the person.
    expect(w.findAll('li').map((l) => l.text())).toEqual(['Press Play. Done', 'Watch it count. Done'])
    expect(w.get('section').attributes('aria-label')).toBe('Try this: Laps')

    const b = flows.createFlow('B').id
    flows.setActiveFlow(b)
    await w.vm.$nextTick()
    expect(w.find('section').exists()).toBe(false) // another flow: not its steps
    flows.setActiveFlow(a)
    await w.vm.$nextTick()
    await w.get('button.close').trigger('click')
    expect(ui.snippetSteps).toBeNull()
    expect(w.find('section').exists()).toBe(false)
  })

  it('an example without steps clears any shown before', () => {
    const ui = useUIStore()
    ui.showSnippetSteps('f', { name: 'X', steps: ['Press Play.'] })
    ui.showSnippetSteps('f', { name: 'Y' })
    expect(ui.snippetSteps).toBeNull()
  })
  it('ticks checked steps off as the flow shows them done, and keeps them ticked', async () => {
    const flows = useFlowsStore()
    const ui = useUIStore()
    const runtime = useRuntimeStore()
    const flow = flows.createFlow('A')
    const steps: SnippetStep[] = [
      { text: 'Press Play.', check: { play: true } },
      { text: 'Press the button.', check: { changed: ['sn-1.value'] } },
      'Listen.',
    ]
    const { idMap, edgeIds } = flows.insertSubgraph([{ id: 'sn-1', nodeType: 'trigger', position: { x: 0, y: 0 }, data: {} }], [])
    const w = mount(SnippetSteps)
    ui.showSnippetSteps(flow.id, { name: 'T', steps }, trackSnippetSteps(steps, flow, idMap, edgeIds))
    await w.vm.$nextTick()
    expect(w.get('.steps-progress').text()).toBe('0 of 3 done')
    expect(w.findAll('button.mark')).toHaveLength(1) // only the step without a check

    runtime.status = 'running'
    await w.vm.$nextTick()
    await w.vm.$nextTick()
    runtime.status = 'stopped' // a step stays ticked
    flows.updateNodeData(idMap['sn-1'], { value: true })
    await w.vm.$nextTick()
    flows.updateNodeData(idMap['sn-1'], { value: false }) // Trigger's pulse falls back: still ticked
    await w.vm.$nextTick()
    await w.vm.$nextTick()
    expect(ui.snippetSteps!.done).toEqual([true, true, false])
    expect(w.findAll('li.done')).toHaveLength(2)
    expect(w.get('.steps-progress').text()).toBe('2 of 3 done')
    await w.get('button.mark').trigger('click')
    expect(ui.snippetSteps!.done).toEqual([true, true, true])
    expect(w.find('button.mark').exists()).toBe(false)
    expect(w.get('.steps-progress').text()).toBe('All done. Keep exploring!')
  })

  it('steps with no check are ticked with their Done button', async () => {
    const ui = useUIStore()
    const flows = useFlowsStore()
    const a = flows.createFlow('A').id
    const w = mount(SnippetSteps)
    ui.showSnippetSteps(a, { name: 'Laps', steps: ['Press Play.', 'Watch it count.'] })
    await w.vm.$nextTick()
    expect(w.get('.steps-progress').text()).toBe('0 of 2 done')
    expect(w.get('button.mark').attributes('aria-label')).toBe('Mark step 1 done')
    await w.get('button.mark').trigger('click')
    expect(w.get('.steps-progress').text()).toBe('1 of 2 done')
  })

  it('Play in another flow does not tick this flow\'s Play step', async () => {
    const flows = useFlowsStore()
    const ui = useUIStore()
    const runtime = useRuntimeStore()
    const a = flows.createFlow('A')
    const steps: SnippetStep[] = [{ text: 'Press Play.', check: { play: true } }]
    const w = mount(SnippetSteps)
    ui.showSnippetSteps(a.id, { name: 'T', steps }, trackSnippetSteps(steps, a, {}, []))
    flows.createFlow('B') // now the open flow
    runtime.status = 'running'
    await w.vm.$nextTick()
    await w.vm.$nextTick()
    expect(ui.snippetSteps!.done).toEqual([false])
  })
})
