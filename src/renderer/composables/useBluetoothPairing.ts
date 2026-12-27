/**
 * Pairing a Bluetooth device, step by step: choose what to look for, wait for the browser's own
 * chooser, then either bind the device to the node that asked or add nodes for it.
 */
import { computed, ref } from 'vue'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { useUIStore, type BluetoothPairTarget } from '@/stores/ui'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { BleAdapter } from '@/services/connections/adapters/BleAdapter'
import type { BleDeviceProfile } from '@/services/ble/defineDeviceProfile'
import { buildDeviceNodeChain, recognizeByName, scanAllOptionalServices } from '@/services/ble/bluetoothScan'

export interface PairedDevice { id: string; name: string }

export type PairingStep =
  | { at: 'choose' }
  | { at: 'waiting'; for: string }
  | { at: 'found'; device: PairedDevice; profile: BleDeviceProfile | null }

/** `target` is the node to pair for, if one asked; `done` is called when there's nothing left to do. */
export function useBluetoothPairing(target: () => BluetoothPairTarget | null, done: () => void) {
  const flows = useFlowsStore()
  const nodeTypes = useNodesStore()
  const ui = useUIStore()
  const { recordParamEdit } = useFlowHistory()

  const step = ref<PairingStep>({ at: 'choose' })
  const error = ref('')
  let scans = 0

  function start(): void {
    scans++
    step.value = { at: 'choose' }
    error.value = ''
  }

  /** Must run inside the click that asked for it: Web Bluetooth opens its chooser only then. */
  async function scan(profile: BleDeviceProfile | null): Promise<void> {
    const mine = ++scans
    error.value = ''
    step.value = { at: 'waiting', for: profile?.label ?? 'a device' }
    try {
      const device = await BleAdapter.scanDevices(profile?.request ?? { acceptAllDevices: true, optionalServices: scanAllOptionalServices() })
      if (mine !== scans) return
      // Asked for by its own filters, it is what was asked for; otherwise its name has to say.
      if (device) found({ id: device.id, name: device.name ?? '' }, profile ?? recognizeByName(device.name))
      else step.value = { at: 'choose' }
    } catch (e) {
      if (mine !== scans) return
      error.value = e instanceof Error ? e.message : 'Could not open the device chooser'
      step.value = { at: 'choose' }
    }
  }

  function found(device: PairedDevice, profile: BleDeviceProfile | null): void {
    step.value = { at: 'found', device, profile }
  }

  /** A device paired before needs no chooser. */
  function reuse(device: PairedDevice): void {
    if (target()) bind(device)
    else found(device, recognizeByName(device.name))
  }

  /** Give the device to the node that asked. Its executor then connects by itself. */
  function bind(device: PairedDevice): void {
    const node = target()
    if (!node) return
    if (!flows.activeFlow?.nodes.some((n) => n.id === node.nodeId)) {
      error.value = 'That node no longer exists — close and try again from the node.'
      return
    }
    const label = node.label || 'node'
    recordParamEdit(node.nodeId, `Pair device to ${label}`, () => flows.updateNodeData(node.nodeId, { deviceId: device.id }))
    ui.selectNodes([node.nodeId])
    ui.notify(`Paired ${device.name || 'device'} to ${label}`, 'success')
    done()
  }

  /** The nodes for what was found: its own node where LATCH has one, else a scanner and a device. */
  const suggested = computed(() => nodesFor(false))
  function nodesFor(generic: boolean) {
    if (step.value.at !== 'found') return null
    const { device, profile } = step.value
    return buildDeviceNodeChain(profile, device.id, (type) => !generic && nodeTypes.getDefinition(type) != null)
  }

  function addNodes({ generic }: { generic: boolean }): void {
    const chain = nodesFor(generic)
    if (!chain) return
    const name = chain.nodes.length === 1 ? 'device node' : 'BLE nodes'
    ui.requestNodeGroupAdd({
      name,
      nodes: chain.nodes.map((n, i) => ({ id: n.key, nodeType: n.nodeType, position: { x: i * 420, y: 0 }, data: n.data })),
      edges: chain.edges.map((e) => ({ source: e.from, sourceHandle: e.fromPort, target: e.to, targetHandle: e.toPort })),
    })
    ui.notify(`Added ${chain.nodes.length === 1 ? 'a' : chain.nodes.length} ${name}`, 'success')
    done()
  }

  /** The name of the device's own node, or null when it would get the generic ones. */
  const ownNode = computed(() => {
    const type = suggested.value?.usedVendorNode ? suggested.value.nodes[0].nodeType : null
    return type && (nodeTypes.getDefinition(type)?.name ?? type)
  })

  return { step, error, ownNode, start, scan, reuse, bind, addNodes }
}
