import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'

const CONNECTIONS = [
  { id: 'broker-1', name: 'Broker', protocol: 'mqtt', url: 'mqtt://me:hunter2@host', password: 'p4ss' },
  { id: 'unused-2', name: 'Other', protocol: 'mqtt', url: 'mqtt://host', password: 'x' },
]
vi.mock('@/composables/usePersistence', () => ({ connectionsOf: async () => CONNECTIONS }))

import ExportAppModal from '@/components/modals/ExportAppModal.vue'
import { resetSecretsAsker, setSecretsAsker, type SecretsAsk } from '@/services/security/exportSecrets'

/** Export App: what it hands main, and which secrets go along. */
describe('ExportAppModal', () => {
  const exportApp = vi.fn()
  let flowId = ''

  beforeEach(() => {
    setActivePinia(createPinia())
    exportApp.mockReset().mockResolvedValue({ path: '/Apps/Night.app' })
    ;(window as unknown as { electronAPI: unknown }).electronAPI = { player: { exportApp } }
    const flows = useFlowsStore()
    flowId = flows.createFlow('Night').id
    flows.addNode('mqtt', { x: 0, y: 0 }, { connectionId: 'broker-1' })
  })
  afterEach(() => {
    resetSecretsAsker()
    delete (window as unknown as { electronAPI?: unknown }).electronAPI
    document.body.innerHTML = ''
  })

  const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!
  async function open() {
    const w = mount(ExportAppModal, { props: { flow: null }, attachTo: document.body })
    await w.setProps({ flow: { id: flowId, name: 'Night' } })
    await flushPromises()
    return w
  }

  it('exports the flow and only the connections it uses, their secrets left out unless ticked', async () => {
    const asked: SecretsAsk[] = []
    setSecretsAsker(async (a) => { asked.push(a); return { keep: new Set([a.items.find((i) => i.control !== 'url')!.key]) } })
    const w = await open()
    expect(document.activeElement).toBe(button('Choose where'))
    ;(document.querySelector('input[value="kiosk"]') as HTMLInputElement).click()
    button('Choose where').click()
    await flushPromises()

    expect(asked[0].items.map((i) => [i.where, i.preview])).toEqual([
      ['Connection “Broker”', 'mqtt://•••@host'],
      ['Connection “Broker”', '•••'],
    ])
    const [request, shown] = exportApp.mock.calls[0]
    expect(shown).toBe('kiosk')
    expect(request).toMatchObject({ flowId, name: 'Night' })
    expect(JSON.parse(request.flow).flow.nodes).toHaveLength(1)
    expect(JSON.parse(request.connections)).toEqual([{ ...CONNECTIONS[0], url: 'mqtt://host' }])
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('stays open when it fails or the person cancels', async () => {
    const w = await open()
    exportApp.mockResolvedValueOnce({ error: 'the disk is full' })
    button('Choose where').click()
    await flushPromises()
    expect(useUIStore().notifications.at(-1)?.message).toBe('Export App: the disk is full')
    setSecretsAsker(async () => 'cancel')
    button('Choose where').click()
    await flushPromises()
    expect(exportApp).toHaveBeenCalledTimes(1)
    expect(w.emitted('close')).toBeUndefined()
  })
})
