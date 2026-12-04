/**
 * The export prompt (decision 28): one box per value holding a secret, none ticked; the main button
 * says what will happen and the export carries exactly the ticked ones. "Include all" ticks them all.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { copyFlow } from '@/services/security/exportSecrets'
import ExportSecretsModal from '@/components/modals/ExportSecretsModal.vue'

const def = {
  id: 'secret-modal-probe', name: 'Probe', version: '1', category: 'debug', description: '', icon: 'x', platforms: ['web'], inputs: [], outputs: [],
  controls: [
    { id: 'apiKey', type: 'text', label: 'API key', default: '' },
    { id: 'url', type: 'text', label: 'URL', default: '' },
  ],
} as unknown as NodeDefinition

let w: VueWrapper
let flowId: string
const written: string[] = []
const controls = () => JSON.parse(written.at(-1)!).flow.nodes[0].controls as Record<string, string>

beforeEach(() => {
  setActivePinia(createPinia())
  useNodesStore().register(def)
  const flows = useFlowsStore()
  flowId = flows.createFlow('Keys').id
  flows.setActiveFlow(flowId)
  flows.addNode('secret-modal-probe', { x: 0, y: 0 }, { apiKey: 'sk-live-123', url: 'https://bob:pw42@api.example/v1' })
  written.length = 0
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { written.push(t) } } })
  w = mount(ExportSecretsModal, { global: { stubs: { teleport: true } } })
})
afterEach(() => w.unmount())

const rows = () => w.findAll('.secret-list input[type="checkbox"]')
const confirm = () => w.get('button.btn-primary')

describe('ExportSecretsModal', () => {
  it('lists each secret masked, none ticked, and leaves them all out by default', async () => {
    const done = copyFlow(flowId)
    await flushPromises()
    expect(w.findAll('.secret-list li').map((li) => li.text())).toEqual([
      expect.stringMatching(/Probe · API key\s*Password field\s*•••/),
      expect.stringMatching(/Probe · URL\s*In text\s*https:\/\/•••@api\.example\/v1/),
    ])
    expect(w.html()).not.toMatch(/sk-live-123|pw42/)
    expect(rows().every((r) => !(r.element as HTMLInputElement).checked)).toBe(true)
    expect(confirm().text()).toBe('Copy without them')
    await confirm().trigger('click')
    expect(await done).toBe(true)
    expect(controls()).toEqual({ apiKey: '', url: 'https://api.example/v1' })
  })

  it('carries one ticked secret, and all with Include all', async () => {
    let done = copyFlow(flowId)
    await flushPromises()
    await rows()[1].setValue(true)
    expect(confirm().text()).toBe('Copy with 1 of 2')
    await confirm().trigger('click')
    await done
    expect(controls()).toEqual({ apiKey: '', url: 'https://bob:pw42@api.example/v1' })

    done = copyFlow(flowId)
    await flushPromises()
    expect(rows().every((r) => !(r.element as HTMLInputElement).checked)).toBe(true) // a new ask starts empty
    await w.get('.secret-all input').setValue(true)
    expect(rows().every((r) => (r.element as HTMLInputElement).checked)).toBe(true)
    expect(confirm().text()).toBe('Copy with all')
    await confirm().trigger('click')
    await done
    expect(controls()).toEqual({ apiKey: 'sk-live-123', url: 'https://bob:pw42@api.example/v1' })
  })

  it('writes nothing on Cancel', async () => {
    const done = copyFlow(flowId)
    await flushPromises()
    await w.get('button.btn-ghost').trigger('click')
    expect(await done).toBe(false)
    expect(written).toHaveLength(0)
  })
})
