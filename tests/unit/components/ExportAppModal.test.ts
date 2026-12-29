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
const web = vi.hoisted(() => ({ saveApp: vi.fn() }))
vi.mock('@/services/exportApp', () => web)

import ExportAppModal from '@/components/modals/ExportAppModal.vue'
import type { AppPlan } from '@/services/exportApp'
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

  it('in a browser, is for the system picked, and says what it can\'t bring', async () => {
    delete (window as unknown as { electronAPI?: unknown }).electronAPI
    const plan: AppPlan = {
      here: 'win',
      tooNew: ['Night Light'],
      choices: [
        { system: 'mac-arm64', label: 'Mac', bytes: 26.6e6, without: [], notarized: true },
        { system: 'win', label: 'Windows', bytes: 95e6, without: ['Hand Tracking'], notarized: false },
      ],
    }
    const w = mount(ExportAppModal, { props: { flow: { id: flowId, name: 'Night', plan } }, attachTo: document.body })
    await flushPromises()
    const said = () => document.querySelector('[role="dialog"]')!.textContent
    expect(said()).toContain('about 95 MB')
    expect(said()).toContain('Hand Tracking')
    expect(said()).toContain('Night Light')
    ;(document.querySelector('input[value="mac-arm64"]') as HTMLInputElement).click()
    await flushPromises()
    expect(said()).toContain('about 27 MB')
    expect(said()).not.toContain('Hand Tracking')

    let finish = (_: string) => {}
    web.saveApp.mockImplementation((_wish, come: (part: number) => void) => { come(0.42); return new Promise((ok) => { finish = ok }) })
    ;[...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Export')!.click()
    await vi.waitFor(() => expect(said()).toContain('Downloading 42%'))
    expect(w.emitted('close')).toBeUndefined()
    finish('Night.zip')
    await vi.waitFor(() => expect(w.emitted('close')).toHaveLength(1))
    const [wish] = web.saveApp.mock.calls[0]
    expect(wish).toMatchObject({ system: 'mac-arm64', window: 'window', name: 'Night' })
    // The secrets nobody ticked stay behind.
    expect(JSON.stringify(wish.connections)).not.toContain('p4ss')
    expect(useUIStore().notifications.at(-1)?.message).toBe('Exported Night.zip. Unzip it and open the app. It asks before it plays the first time.')
  })
})
