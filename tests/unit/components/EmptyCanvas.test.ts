import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useUIStore } from '@/stores/ui'
import { flowSnippets, STARTER_FLOW_IDS } from '@/data/flow-snippets'
import EmptyCanvas from '@/components/canvas/EmptyCanvas.vue'

beforeEach(() => setActivePinia(createPinia()))

describe('the empty canvas', () => {
  it('offers the starters, in their order, and says what each needs', async () => {
    const w = mount(EmptyCanvas)
    const cards = w.findAll('.starter-template')
    const starters = STARTER_FLOW_IDS.map((id) => flowSnippets.find((s) => s.id === id)!)
    expect(cards.map((c) => c.get('.starter-name').text())).toEqual(starters.map((s) => s.name))
    expect(cards.map((c) => c.find('.starter-needs').exists())).toEqual(starters.map((s) => !!s.requires?.length))
    await cards[1].trigger('click')
    expect(w.emitted('start')).toEqual([[STARTER_FLOW_IDS[1]]])
  })

  it('leads on to the examples, the demo and the library', async () => {
    const w = mount(EmptyCanvas), ui = useUIStore()
    const press = (text: string) => w.findAll('button').find((b) => b.text().includes(text))!.trigger('click')
    await press('example flows')
    expect([ui.nodeExplorerOpen, ui.nodeExplorerTab]).toEqual([true, 'snippets'])
    await press('node library')
    expect(ui.nodeExplorerTab).toBe('nodes')
    await press('full demo')
    expect(w.emitted('demo')).toHaveLength(1)
  })
})
