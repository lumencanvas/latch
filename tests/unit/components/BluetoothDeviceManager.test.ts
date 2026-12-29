/** Adding or pairing a Bluetooth device. The browser's own chooser is `BleAdapter.scanDevices` here. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { effectScope, nextTick, type EffectScope } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { useNodesStore } from '@/stores/nodes'
import { allNodes } from '@/registry'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { useNodeDrop } from '@/composables/useNodeDrop'
import { deviceProfiles } from '@/services/ble/deviceProfileRegistry'
import { BleAdapter } from '@/services/connections/adapters/BleAdapter'
import BluetoothDeviceManagerModal from '@/components/modals/BluetoothDeviceManagerModal.vue'

let w: VueWrapper
let scope: EffectScope
let flows: ReturnType<typeof useFlowsStore>
let ui: ReturnType<typeof useUIStore>
const scan = vi.spyOn(BleAdapter, 'scanDevices')
const known = vi.spyOn(BleAdapter, 'listKnownDevices')
const forget = vi.spyOn(BleAdapter, 'forgetDevice')

const noBluetooth = () => { delete (navigator as { bluetooth?: unknown }).bluetooth }
const body = () => document.querySelector<HTMLElement>('[role="dialog"]')!
const button = (text: string | RegExp) => [...body().querySelectorAll('button')].find((b) => (typeof text === 'string' ? b.textContent!.includes(text) || b.getAttribute('aria-label') === text : text.test(b.textContent!)))!
const press = async (text: string | RegExp) => { button(text).click(); await flushPromises(); await nextTick() }
const added = () => flows.activeFlow!.nodes.map((n) => ({ type: n.data.nodeType, deviceId: n.data.deviceId }))
const vendor = deviceProfiles.find((p) => p.suggests.some((s) => s.nodeType === 'muse-eeg'))!
const standard = deviceProfiles.find((p) => p.suggests.every((s) => s.nodeType.startsWith('ble-')))!

async function open(target?: { nodeId: string; nodeType: string; label?: string }) {
  ui.openBluetoothDeviceManager(target ?? null)
  await flushPromises()
}

beforeEach(() => {
  setActivePinia(createPinia())
  Object.defineProperty(navigator, 'bluetooth', { value: {}, configurable: true })
  scan.mockReset(); known.mockReset().mockResolvedValue([]); forget.mockReset().mockResolvedValue(undefined as never)
  const nodes = useNodesStore()
  for (const d of allNodes) nodes.register(d)
  flows = useFlowsStore()
  ui = useUIStore()
  flows.createFlow('T')
  scope = effectScope()
  scope.run(() => useNodeDrop({ project: (p) => p, shown: () => true }))
  w = mount(BluetoothDeviceManagerModal, { attachTo: document.body })
})
afterEach(() => { w.unmount(); scope.stop(); noBluetooth(); document.body.innerHTML = '' })

describe('adding a device', () => {
  it('one it knows gets its own node, bound to it, as one step', async () => {
    scan.mockResolvedValue({ id: 'dev1', name: 'Muse-1234' } as never)
    await open()
    const h = scope.run(() => useFlowHistory())!
    await press(vendor.label)
    expect(scan).toHaveBeenCalledWith(vendor.request)
    expect(body().textContent).toContain('Recognized')
    expect(body().textContent).toContain('Muse-1234')
    await press(/^\s*Add .* node/)
    expect(added()).toEqual([{ type: 'muse-eeg', deviceId: 'dev1' }])
    expect(ui.bluetoothDeviceManagerOpen).toBe(false)
    h.undo()
    expect(added()).toEqual([])
  })

  it('or the generic pair, wired, if you would rather', async () => {
    scan.mockResolvedValue({ id: 'dev1', name: 'Muse-1234' } as never)
    await open()
    await press(vendor.label)
    await press('Use generic BLE nodes')
    expect(added()).toEqual([{ type: 'ble-scanner', deviceId: 'dev1' }, { type: 'ble-device', deviceId: undefined }])
    expect(flows.activeFlow!.edges).toHaveLength(1)
  })

  it('a standard one gets the pair, set up for its service', async () => {
    scan.mockResolvedValue({ id: 'dev2', name: 'HR Strap' } as never)
    await open()
    await press(standard.label)
    await press('Add BLE nodes')
    expect(added().map((n) => n.type)).toEqual(['ble-scanner', 'ble-device'])
    expect(flows.activeFlow!.nodes[0].data.serviceFilter).toBe('custom')
  })

  it('scanning for anything takes one it does not know', async () => {
    scan.mockResolvedValue({ id: 'dev3', name: '' } as never)
    await open()
    await press('Scan all devices')
    expect(scan.mock.calls[0][0]).toMatchObject({ acceptAllDevices: true })
    expect(body().textContent).toContain('Unknown device')
    expect(body().textContent).toContain('Unnamed device')
    await press('Back')
    expect(button('Scan all devices')).toBeTruthy()
    await press('Scan all devices')
    await press('Add generic BLE nodes')
    expect(added()[0]).toEqual({ type: 'ble-scanner', deviceId: 'dev3' })
  })

  it('cancelling the chooser goes back, and an error is said', async () => {
    scan.mockResolvedValueOnce(null as never).mockRejectedValueOnce(new Error('Bluetooth is off'))
    await open()
    await press('Scan all devices')
    expect(body().querySelector('[role="alert"]')).toBeNull()
    await press('Scan all devices')
    expect(body().querySelector('[role="alert"]')!.textContent).toContain('Bluetooth is off')
    ui.closeBluetoothDeviceManager()
    await nextTick()
    await open()
    expect(body().querySelector('[role="alert"]')).toBeNull()
  })

  it('a chooser answered after the dialog was closed changes nothing', async () => {
    let answer!: (d: unknown) => void
    scan.mockReturnValueOnce(new Promise((r) => { answer = r }) as never)
    await open()
    await press('Scan all devices')
    expect(body().textContent).toContain('Waiting for a device')
    ui.closeBluetoothDeviceManager()
    await nextTick()
    await open()
    answer({ id: 'late', name: 'Muse-9' })
    await flushPromises()
    expect(button('Scan all devices')).toBeTruthy()
  })

  it('moves the focus to what comes next', async () => {
    scan.mockResolvedValue({ id: 'dev1', name: 'Muse-1234' } as never)
    await open()
    await press(vendor.label)
    await nextTick()
    expect(document.activeElement!.textContent).toMatch(/Add .* node/)
  })
})

describe('pairing for a node', () => {
  it('binds the device to that node, and adds none', async () => {
    const n = flows.addNode('muse-eeg', { x: 0, y: 0 })!
    scan.mockResolvedValue({ id: 'dev1', name: 'Muse-1234' } as never)
    await open({ nodeId: n.id, nodeType: 'muse-eeg', label: 'My Muse' })
    const h = scope.run(() => useFlowHistory())!
    expect(body().textContent).toContain('My Muse')
    expect(body().querySelector('[data-autofocus]')!.textContent).toContain(vendor.label)
    await press(vendor.label)
    await press('Bind to this node')
    expect(added()).toEqual([{ type: 'muse-eeg', deviceId: 'dev1' }])
    expect(ui.selectedNodes).toEqual([n.id])
    h.undo()
    expect(added()[0].deviceId || '').toBe('')
  })

  it('says so when the node has gone', async () => {
    const n = flows.addNode('muse-eeg', { x: 0, y: 0 })!
    known.mockResolvedValue([{ id: 'old', name: 'Old Muse', connected: false }])
    await open({ nodeId: n.id, nodeType: 'muse-eeg' })
    flows.removeNode(n.id)
    await press(/^\s*Pair\s*$/)
    expect(body().querySelector('[role="alert"]')!.textContent).toContain('no longer exists')
  })
})

describe('devices paired before', () => {
  it('can be used again without the chooser, or forgotten', async () => {
    known.mockResolvedValue([{ id: 'old', name: 'Muse-0001', connected: true }])
    await open()
    await press('Use')
    expect(scan).not.toHaveBeenCalled()
    expect(body().textContent).toContain('Recognized')
    await press('Back')
    known.mockResolvedValue([])
    await press('Forget Muse-0001')
    expect(forget).toHaveBeenCalledWith('old')
    expect(body().textContent).not.toContain('Muse-0001')
  })
})

it('says when the browser has no Bluetooth', async () => {
  noBluetooth()
  w.unmount()
  w = mount(BluetoothDeviceManagerModal, { attachTo: document.body })
  await open()
  expect(body().querySelector('[role="alert"]')!.textContent).toContain("isn't available in this browser")
})
