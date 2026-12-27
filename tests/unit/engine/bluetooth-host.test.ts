/**
 * Bluetooth shared between the two kinds of node (engine/hybrid/host/bluetooth.ts): a device one
 * finds is the other's too, and a link both use closes with the last of them. What each node does
 * alone is compared by its stories (tests/helpers/coreNode.ts). Needs the core built.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import type { Edge, Node } from '@vue-flow/core'
import { builtinExecutors } from '../../helpers/builtins'
import { collectedLifecycles } from '@/engine/nodeState'
import { HybridEngine, loadCore } from '@/engine/hybrid'
import { engineApp } from '@/stores/engineApp'
import { typesInTypeScript } from '@/engine/hybrid/placement'
import { allNodes } from '@/registry'
import { BleAdapter } from '@/services/connections/adapters/BleAdapter'
import { useNodesStore } from '@/stores/nodes'
import { FakeBluetooth, FakeDevice } from '../../helpers/fakeBluetooth'

const WASM = path.resolve('src/renderer/engine/hybrid/pkg/core_bg.wasm')
const node = (id: string, nodeType: string, data = {}) => ({ id, type: 'custom', position: { x: 0, y: 0 }, data: { nodeType, ...data } }) as unknown as Node

let radio: FakeBluetooth
let engine: HybridEngine

/** The scanner bound to the strap, its device into a BLE Device that connects by itself. */
async function play(inTypeScript: string[]): Promise<void> {
  typesInTypeScript.value = new Set(inTypeScript)
  setActivePinia(createPinia())
  for (const d of allNodes) useNodesStore().register(d)
  engine = new HybridEngine(engineApp(), () => loadCore(fs.readFileSync(WASM)))
  await engine.ready
  for (const [t, fn] of Object.entries(builtinExecutors)) engine.registerExecutor(t, fn)
  engine.registerLifecycles(collectedLifecycles())
  engine.updateGraph(
    [node('scan', 'ble-scanner', { deviceId: 'strap' }), node('dev', 'ble-device', { autoConnect: true })],
    [{ id: 'e', source: 'scan', sourceHandle: 'device', target: 'dev', targetHandle: 'device' } as Edge],
  )
  for (let i = 0; i < 12; i++) {
    await engine.executeFrame()
    await new Promise((r) => setTimeout(r, 0))
  }
}

const out = (id: string, port: string): unknown => engine.getOutputValue(id, port)

beforeEach(() => {
  radio = new FakeBluetooth(() => {})
  radio.script({ id: 'strap', name: 'Polar H10', granted: true, services: [{ uuid: '0000180d-0000-1000-8000-00805f9b34fb', characteristics: [{ uuid: '00002a37-0000-1000-8000-00805f9b34fb', properties: ['notify'] }] }] })
  vi.stubGlobal('BluetoothDevice', FakeDevice)
  Object.defineProperty(navigator, 'bluetooth', { value: radio.api, configurable: true })
  BleAdapter.resetForTest()
})

afterEach(() => {
  engine.stop()
  engine.dispose()
  typesInTypeScript.value = new Set()
  delete (navigator as { bluetooth?: unknown }).bluetooth
  vi.unstubAllGlobals()
})

describe.skipIf(!fs.existsSync(WASM))('Bluetooth, between Rust and TypeScript nodes', () => {
  it.each([
    ['both in Rust', []],
    ['the scanner in TypeScript', ['ble-scanner']],
    ['the device in TypeScript', ['ble-device']],
  ])('a scanner\'s device connects: %s', async (_, inTypeScript) => {
    await play(inTypeScript)
    expect(out('scan', 'device')).toBe(radio.device('strap'))
    expect(out('dev', 'status')).toBe('connected')
    expect(out('dev', 'deviceName')).toBe('Polar H10')
    expect(out('dev', 'services')).toHaveLength(1)
    engine.stop()
    expect(radio.device('strap').gatt.connected).toBe(false)
  })

  it('a link a TypeScript node uses too closes with the last of them', async () => {
    const adapter = new BleAdapter('ts', { id: 'ts', name: 'ts', protocol: 'ble', serviceUUID: '', autoConnect: false, autoReconnect: false })
    adapter.setDevice(radio.device('strap') as unknown as BluetoothDevice)
    await adapter.connect()
    await play([])
    engine.stop()
    expect(radio.device('strap').gatt.connected).toBe(true)
    adapter.dispose()
    expect(radio.device('strap').gatt.connected).toBe(false)
  })

  it('a device forgotten in the app is not found again', async () => {
    await play([])
    await BleAdapter.forgetDevice('strap')
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000)
    for (let i = 0; i < 4; i++) {
      await engine.executeFrame()
      await new Promise((r) => setTimeout(r, 0))
    }
    expect(out('scan', 'status')).toBe('awaiting-pairing')
    expect(out('scan', 'device')).toBeNull()
  })
})
