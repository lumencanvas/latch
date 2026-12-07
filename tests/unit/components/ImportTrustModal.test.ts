/**
 * The import prompt's two forms: code (open disabled, trust, cancel), and a file without code that
 * can reach the camera, devices or the network (decision 53): what it can reach, Open or Cancel.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import ImportTrustModal from '@/components/modals/ImportTrustModal.vue'
import { requestImportTrust, type FlowTrustSummary } from '@/services/security/flowTrust'

let w: VueWrapper
afterEach(() => w.unmount())

const summary = (over: Partial<FlowTrustSummary>): FlowTrustSummary => ({ codeNodes: [], capabilities: [], hosts: [], reach: [], ...over })

describe('ImportTrustModal', () => {
  it('a file without code that reaches the camera: says what it can reach; Open and Cancel', async () => {
    w = mount(ImportTrustModal, { global: { stubs: { teleport: true } } })
    const asked = requestImportTrust(summary({ reach: ['Access your camera or microphone', 'Connect to a.example'], capabilities: ['Run custom GLSL shaders on your GPU'] }))
    await flushPromises()
    expect(w.get('#import-trust-title').text()).toBe('This file can reach your devices or the network')
    expect(w.findAll('.cap-list li').map((li) => li.text())).toEqual(['Access your camera or microphone', 'Connect to a.example'])
    expect(w.findAll('.modal-actions button').map((b) => b.text())).toEqual(['Cancel', 'Open'])
    expect(w.get('[data-autofocus]').text()).toBe('Cancel') // Enter doesn't open it
    await w.get('button.btn-primary').trigger('click')
    expect(await asked).toBe('trust')

    const again = requestImportTrust(summary({ reach: ['Use your MQTT connections'] }))
    await flushPromises()
    await w.get('button.btn-ghost').trigger('click')
    expect(await again).toBe('cancel')
  })

  it('a file with code keeps its three choices, the safe one first in focus', async () => {
    w = mount(ImportTrustModal, { global: { stubs: { teleport: true } } })
    const asked = requestImportTrust(summary({ codeNodes: [{ flowName: 'F', nodeId: 'n', type: 'function', what: 'runs custom JavaScript', preview: 'return 1' }], reach: ['Access your camera or microphone'] }))
    await flushPromises()
    expect(w.get('#import-trust-title').text()).toBe('This file contains code')
    expect(w.findAll('.modal-actions button').map((b) => b.text())).toEqual(['Cancel', 'Trust and run', 'Open with code disabled'])
    expect(w.get('[data-autofocus]').text()).toBe('Open with code disabled')
    await w.get('button.btn-primary').trigger('click')
    expect(await asked).toBe('disable')
  })
})
