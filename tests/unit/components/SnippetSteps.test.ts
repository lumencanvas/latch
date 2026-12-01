/** A "Start here" example's steps (decision 14): beside the flow it went into, until closed. */
import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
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
    expect(w.findAll('li').map((l) => l.text())).toEqual(['Press Play.', 'Watch it count.'])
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
})
