import { markRaw } from 'vue'
import { defineNode } from '@/engine/defineNode'
import { pressWhilePlaying } from '@/engine/nodePresses'
import type { NodeDefinition } from '@/stores/nodes'
import BleCharacteristicPanel from './BleCharacteristicPanel.vue'

const definition: NodeDefinition = {
  id: 'ble-characteristic',
  name: 'BLE Characteristic',
  version: '1.0.0',
  category: 'devices',
  description: 'Read, write, and subscribe to BLE characteristic values — pick a device, then a service & characteristic',
  icon: 'radio-receiver',
  platforms: ['web', 'electron'],
  requires: ['bluetooth'],
  component: markRaw(BleCharacteristicPanel),
  inputs: [
    { id: 'device', type: 'data', label: 'Device' },
    { id: 'read', type: 'trigger', label: 'Read' },
    { id: 'write', type: 'data', label: 'Write Data' },
    { id: 'writeTrigger', type: 'trigger', label: 'Write Trigger' },
  ],
  outputs: [
    { id: 'value', type: 'any', label: 'Value' },
    { id: 'rawValue', type: 'data', label: 'Raw Value' },
    { id: 'text', type: 'string', label: 'Text' },
    { id: 'formatted', type: 'string', label: 'Formatted' },
    { id: 'notified', type: 'trigger', label: 'Notified' },
    { id: 'properties', type: 'data', label: 'Properties' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    {
      id: 'deviceId',
      type: 'ble-pair',
      label: 'Device ID',
      default: '',
      props: { placeholder: 'Set by "Pair device…" or wire a Device' },
    },
    {
      id: 'serviceUUID',
      type: 'text',
      label: 'Service UUID',
      default: '',
      props: { placeholder: 'e.g., 180d or 0000180d-...' },
    },
    {
      id: 'characteristicUUID',
      type: 'text',
      label: 'Characteristic UUID',
      default: '',
      props: { placeholder: 'e.g., 2a37 or 00002a37-...' },
    },
    {
      id: 'dataFormat',
      type: 'select',
      label: 'Data Format',
      default: 'auto',
      props: {
        options: [
          { label: 'Auto (Use Profile)', value: 'auto' },
          { label: 'Unsigned 8-bit', value: 'uint8' },
          { label: 'Signed 8-bit', value: 'int8' },
          { label: 'Unsigned 16-bit', value: 'uint16' },
          { label: 'Signed 16-bit', value: 'int16' },
          { label: 'Unsigned 32-bit', value: 'uint32' },
          { label: 'Signed 32-bit', value: 'int32' },
          { label: 'Float 32-bit', value: 'float32' },
          { label: 'Float 64-bit', value: 'float64' },
          { label: 'UTF-8 String', value: 'utf8' },
          { label: 'Raw Bytes', value: 'raw' },
        ],
      },
    },
    {
      id: 'enableNotifications',
      type: 'toggle',
      label: 'Enable Notifications',
      default: true,
    },
    {
      id: 'continuous',
      type: 'toggle',
      label: 'Continuous Read',
      default: false,
    },
  ],
  tags: ['ble', 'bluetooth', 'characteristic', 'gatt', 'read', 'write', 'notify'],
  info: {
    overview:
      'Reads, writes, and subscribes to individual BLE characteristic values. Pair a device on the node (or wire a BLE Device), and it discovers the device\'s services and characteristics for you — pick them from the dropdowns by name instead of typing UUIDs. Notifications push updated values as they arrive.',
    tips: [
      'Click "Pair device…" on the node to bind a device directly — no separate BLE Scanner/Device node needed.',
      'Once connected, choose the Service then the Characteristic from the dropdowns; R/W/N badges show what each supports.',
      'Enable notifications to receive continuous updates without polling; use Auto format for standard Bluetooth SIG profiles.',
    ],
    pairsWith: ['ble-scanner', 'ble-device', 'monitor', 'json-parse'],
  },
}

export default defineNode({
  definition,
  actions: {
    /** The panel's Read button: one read. */
    read: (nodeId) => pressWhilePlaying(nodeId, 'read', 'Reading…', 'Play the flow to read it'),
  },
})
