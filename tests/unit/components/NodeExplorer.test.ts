/** The node explorer: finding a node or an example, reading about it, and asking the editor for it. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useNodesStore } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'
import { allNodes } from '@/registry'
import { flowSnippets } from '@/data/flow-snippets'
import NodeExplorerModal from '@/components/modals/NodeExplorerModal.vue'

let w: VueWrapper
let ui: ReturnType<typeof useUIStore>

const all = (sel: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLElement>(sel)]
const button = (name: string, within: ParentNode = document) =>
  all('button', within).find((b) => (b.getAttribute('aria-label') ?? b.textContent!.trim().replace(/\s+/g, ' ')).startsWith(name))!
async function press(name: string, within?: ParentNode): Promise<void> {
  button(name, within).click()
  await flushPromises()
}
const cards = () => all('.node-card .card-name').map((c) => c.textContent!.trim())
const examples = () => all('.flow-snippet .snippet-name').map((c) => c.textContent!.trim())
const count = (category: string) => Number(all('.cat-item').find((b) => b.querySelector('.cat-label')!.textContent === category)?.querySelector('.cat-count')!.textContent)
const field = () => document.querySelector<HTMLInputElement>('.search-input')!
async function type(words: string): Promise<void> {
  field().value = words
  field().dispatchEvent(new Event('input'))
  await flushPromises()
}

beforeEach(async () => {
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) nodes.register(d)
  ui = useUIStore()
  w = mount(NodeExplorerModal, { attachTo: document.body })
  ui.openNodeExplorer()
  await flushPromises()
})
afterEach(() => { w.unmount(); document.body.innerHTML = '' })

describe('finding a node', () => {
  it('starts in the search field, with everything listed', () => {
    expect(document.activeElement).toBe(field())
    expect(cards()).toHaveLength(allNodes.length)
    expect(count('All')).toBe(allNodes.length)
  })

  it('lists a category, and a word looks in all of them again', async () => {
    await press('Audio')
    expect(cards()).toHaveLength(count('Audio'))
    expect(button('Audio').getAttribute('aria-pressed')).toBe('true')
    await type('muse')
    expect(cards()[0]).toBe('Muse EEG')
    expect(button('All').getAttribute('aria-pressed')).toBe('true')
  })

  it("says how many each category has of what's found, and one chosen then narrows it", async () => {
    await type('noise')
    const found = cards().length
    expect(count('All')).toBe(found)
    expect(all('.cat-item').length).toBeLessThan(12)
    await press('Audio')
    expect(cards()).toContain('Noise (audio)')
    expect(cards()).toHaveLength(count('Audio'))
    expect(cards().length).toBeLessThan(found)
    // the next letter stays there
    await type('noise (')
    expect(button('Audio').getAttribute('aria-pressed')).toBe('true')
    await type('noise zzz')
    expect(cards()).toEqual([])
    expect(document.querySelector('.nothing')!.textContent).toContain('“noise zzz”')
    expect(button('Audio')).toBeDefined()
  })

  it('narrows by tags, and a tag nothing has any more lets go', async () => {
    const chip = () => all('.chips .chip')
    const [first, second] = chip().map((c) => c.textContent!.trim())
    await press(first, document.querySelector('.chips')!)
    const one = cards().length
    expect(one).toBeLessThan(allNodes.length)
    await press(second, document.querySelector('.chips')!)
    expect(cards().length).toBeGreaterThan(one)
    expect(chip().filter((c) => c.getAttribute('aria-pressed') === 'true')).toHaveLength(2)
    await press('Clear', document.querySelector('.chips')!)
    expect(cards()).toHaveLength(allNodes.length)
    await press(first, document.querySelector('.chips')!)
    await type('thermal printer')
    expect(cards()).toContain('Thermal Printer')
  })
})

describe('reading about one', () => {
  it('opens with its name focused, says what it has, and Back returns to its card', async () => {
    document.querySelector<HTMLElement>('[data-node-id="map-range"]')!.click()
    await flushPromises()
    expect(document.activeElement!.textContent!.trim()).toBe('Map Range')
    const detail = document.querySelector('.node-detail')!
    expect(all('h3', detail).map((h) => h.textContent)).toEqual(expect.arrayContaining(['Inputs', 'Outputs', 'Controls', 'Tips', 'Works well with']))
    const next = all('.pair', detail)[0]
    const name = next.textContent!.trim()
    next.click()
    await flushPromises()
    expect(document.activeElement!.textContent!.trim()).toBe(name)
    await press('Back')
    expect(document.activeElement!.querySelector('.card-name')!.textContent!.trim()).toBe(name)
  })

  it('Enter opens the best match, and typing goes back to the list', async () => {
    await type('lfo')
    field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushPromises()
    expect(document.querySelector('.node-detail h2')!.textContent!.trim()).toBe('LFO')
    await type('lf')
    expect(document.querySelector('.node-detail')).toBeNull()
  })

  it('adds it, and closes', async () => {
    document.querySelector<HTMLElement>('[data-node-id="lfo"]')!.click()
    await flushPromises()
    await press('Add to flow')
    expect(ui.pendingNodeAdds).toEqual(['lfo'])
    expect(ui.editorAsks).toBe(1)
    expect(ui.nodeExplorerOpen).toBe(false)
  })

  it('has the examples it is in, to insert or open', async () => {
    const example = flowSnippets.find((s) => s.relatedNodes.includes('oscilloscope'))!
    document.querySelector<HTMLElement>('[data-node-id="oscilloscope"]')!.click()
    await flushPromises()
    await press(`Open ${example.name} as a new flow`)
    expect(ui.openingSnippetId).toBe(example.id)
    expect(ui.nodeExplorerOpen).toBe(false)
  })
})

describe('the example flows', () => {
  beforeEach(() => press('Example flows'))

  it('are counted by category, and grouped by interest', async () => {
    expect(examples()).toHaveLength(flowSnippets.length)
    expect(count('All')).toBe(flowSnippets.length)
    expect(count('Audio')).toBe(flowSnippets.filter((s) => s.category === 'audio').length)
    await press('Hardware')
    expect(all('.group-title').map((h) => h.textContent!.trim())).toEqual(['Hardware'])
    await press('Audio')
    // no hardware among the audio ones: all of them, and All says so
    if (!flowSnippets.some((s) => s.category === 'audio' && s.persona === 'Hardware')) {
      expect(examples()).toHaveLength(count('Audio'))
      expect(button('✓ All').getAttribute('aria-pressed')).toBe('true')
    }
  })

  it('are found by a word, the group with the best match first', async () => {
    await type('laps')
    expect(examples()[0]).toBe('Laps')
    await press('Insert Laps')
    expect(ui.placingSnippetId).toBe(flowSnippets.find((s) => s.name === 'Laps')!.id)
    expect(ui.nodeExplorerOpen).toBe(false)
  })

  it('opens on them when asked to, afresh each time', async () => {
    await type('laps')
    ui.closeNodeExplorer()
    await flushPromises()
    ui.openNodeExplorer('snippets')
    await flushPromises()
    expect(field().value).toBe('')
    expect(examples()).toHaveLength(flowSnippets.length)
  })

  it('the arrow keys go between the tabs', async () => {
    button('Example flows').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await flushPromises()
    expect(document.activeElement!.textContent!.trim()).toBe('Nodes')
    expect(cards()).toHaveLength(allNodes.length)
  })
})
