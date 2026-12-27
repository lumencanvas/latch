import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { risingEdge } from '@/engine/trigger'
import { getServiceName, getCharacteristicName } from '@/services/ble/BleProfileRegistry'
import { BleAdapter } from '@/services/connections/adapters/BleAdapter'
import { bleAdapters, bleDeviceState } from '../../shared/connectivity/shared'
import declaration from '@/registry/connectivity/ble-device/node'

const executor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const deviceInput = ctx.inputs.get('device') as BluetoothDevice | null
  // Connect / disconnect fire on the trigger's RISING edge only — a held-high trigger must
  // not re-issue connect/disconnect every frame (disconnect in particular raced the async
  // status flip, re-calling adapter.disconnect() ~60×/s). Computed here, before the no-device
  // early return, so the edge state stays current while no device is wired (else a trigger
  // held across that gap was swallowed / fired late). autoConnect stays level-driven below.
  const hasConnectTrigger = risingEdge(ctx.nodeId, 'connect', ctx.inputs.get('connect'))
  const hasDisconnectTrigger = risingEdge(ctx.nodeId, 'disconnect', ctx.inputs.get('disconnect'))
  const autoConnect = (ctx.controls.get('autoConnect') as boolean) ?? false
  const autoReconnect = (ctx.controls.get('autoReconnect') as boolean) ?? true
  const serviceUUID = (ctx.controls.get('serviceUUID') as string) ?? ''

  const outputs = new Map<string, unknown>()

  // Initialize state
  let state = bleDeviceState.get(ctx.nodeId)
  if (!state) {
    state = { adapter: null, services: [], connected: false, status: 'idle', error: null }
    bleDeviceState.set(ctx.nodeId, state)
  }

  // Check if we have a device
  if (!deviceInput) {
    outputs.set('services', [])
    outputs.set('characteristics', [])
    outputs.set('deviceName', '')
    outputs.set('deviceId', '')
    outputs.set('connected', false)
    outputs.set('status', 'no device')
    outputs.set('error', null)
    return outputs
  }

  // Create or update adapter if device changed
  const existingAdapter = bleAdapters.get(ctx.nodeId)
  if (!existingAdapter || existingAdapter.getDeviceInfo()?.id !== deviceInput.id) {
    // Dispose old adapter
    if (existingAdapter) {
      existingAdapter.dispose()
    }

    // Create new adapter
    const adapter = new BleAdapter(ctx.nodeId, {
      id: ctx.nodeId,
      name: deviceInput.name || 'BLE Device',
      protocol: 'ble',
      serviceUUID: serviceUUID,
      autoConnect: false,
      autoReconnect: autoReconnect,
      reconnectDelay: 1000,
      maxReconnectAttempts: 5,
    })

    // Reuse the device handed in on the port (from ble-scanner) instead of
    // popping the native chooser again on connect.
    adapter.setDevice(deviceInput)

    bleAdapters.set(ctx.nodeId, adapter)
    state.adapter = adapter
    // Fresh adapter for a new device: reset the edge-trigger + connection flags.
    state.autoConnectFired = false
    state.connected = false

    // Set up status listener
    adapter.onStatusChange((statusInfo) => {
      const nodeState = bleDeviceState.get(ctx.nodeId)
      if (nodeState) {
        nodeState.connected = statusInfo.status === 'connected'
        nodeState.status = statusInfo.status
        nodeState.error = statusInfo.error || null
      }
    })
  }

  const adapter = state.adapter

  if (adapter) {
    if (hasDisconnectTrigger && state.connected) {
      try {
        await adapter.disconnect()
        state.connected = false
        state.status = 'disconnected'
        state.services = []
      } catch (error) {
        state.error = error instanceof Error ? error.message : 'Disconnect failed'
      }
    } else if (hasConnectTrigger || (autoConnect && !state.autoConnectFired)) {
      // autoConnect is EDGE-triggered (fires once); the adapter's own autoReconnect owns
      // retries. Guard on canConnect() so we never re-drive connect() from the per-frame
      // loop while the adapter is connecting/reconnecting/error-parked (which would either
      // throw 'Cannot connect from state: …' every frame or hammer a dead device).
      if (autoConnect) state.autoConnectFired = true
      if (adapter.canConnect()) {
        state.status = 'connecting'
        try {
          await adapter.connect()
          state.connected = true
          state.status = 'connected'

          // Enumerate services
          state.services = await adapter.getServices()
        } catch (error) {
          state.error = error instanceof Error ? error.message : 'Connection failed'
          state.status = 'error'
        }
      }
    }
  }

  // Build characteristics list from services
  const characteristics: Array<{ uuid: string; name: string; serviceUuid: string; serviceName: string; properties: Record<string, boolean> }> = []
  for (const service of state.services) {
    for (const char of service.characteristics) {
      characteristics.push({
        uuid: char.uuid,
        name: getCharacteristicName(char.uuid),
        serviceUuid: service.uuid,
        serviceName: getServiceName(service.uuid),
        properties: char.properties as unknown as Record<string, boolean>,
      })
    }
  }

  outputs.set('services', state.services)
  outputs.set('characteristics', characteristics)
  outputs.set('deviceName', deviceInput.name || '')
  outputs.set('deviceId', deviceInput.id)
  outputs.set('connected', state.connected)
  outputs.set('status', state.status)
  outputs.set('error', state.error)

  return outputs
}

export default defineNode({ ...declaration, executor })
