import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { BleAdapter } from '@/services/connections/adapters/BleAdapter'
import { risingEdge } from '@/engine/trigger'
import { bleScannerState } from '../../shared/connectivity/shared'
import declaration from '@/registry/connectivity/ble-scanner/node'

const executor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  // Rising edge, computed every frame before any early return. Level-testing re-opened the
  // device chooser again right after each pick/cancel while the trigger was held high.
  const scanEdge = risingEdge(ctx.nodeId, 'trigger', ctx.inputs.get('trigger'))
  const serviceFilter = (ctx.controls.get('serviceFilter') as string) ?? 'any'
  const customServiceUUID = (ctx.controls.get('customServiceUUID') as string) ?? ''
  const nameFilter = (ctx.controls.get('nameFilter') as string) ?? ''
  const boundDeviceId = (ctx.controls.get('deviceId') as string) ?? ''

  const outputs = new Map<string, unknown>()

  // Initialize state
  let state = bleScannerState.get(ctx.nodeId)
  if (!state) {
    state = { device: null, scanning: false, status: 'idle', error: null }
    bleScannerState.set(ctx.nodeId, state)
  }

  // Check if Web Bluetooth API is available
  if (!('bluetooth' in navigator)) {
    outputs.set('device', null)
    outputs.set('deviceName', '')
    outputs.set('deviceId', '')
    outputs.set('scanning', false)
    outputs.set('status', 'unsupported')
    outputs.set('error', 'Web Bluetooth API not supported')
    return outputs
  }

  // Gesture-free bind: reconnect to a device the "Add Bluetooth Device" panel
  // already granted, resolved by id via getDevices() — no second chooser. Legal
  // from the render loop (getDevices/gatt.connect need no user gesture, unlike
  // requestDevice). The resolve is AUTHORITATIVE: state.device tracks the actual
  // grant, so it drops when the grant is revoked or the bound id is retargeted.
  if (boundDeviceId) {
    // Retarget: a changed bound id resets the throttle (so it resolves at once) and
    // drops the previous device (so outputs never emit the stale device for ~2s).
    if (state.boundAttemptId !== boundDeviceId) {
      state.boundAttemptId = boundDeviceId
      state.lastBindAttempt = 0
      state.device = null
    }
    const now = Date.now()
    // Re-verify on the throttle even when already bound, so a revoked grant is noticed.
    if (!state.scanning && now - (state.lastBindAttempt ?? 0) >= 2000) {
      state.lastBindAttempt = now
      try {
        const bound = await BleAdapter.getDeviceById(boundDeviceId)
        // Reassign only on an actual change (present↔revoked) to avoid churning a same-id
        // device object downstream every tick.
        if ((bound?.id ?? null) !== (state.device?.id ?? null)) state.device = bound
        state.status = bound ? 'selected' : 'awaiting-pairing'
        state.error = null
      } catch {
        state.device = null
        state.status = 'awaiting-pairing'
      }
    }
  } else if (state.boundAttemptId) {
    // deviceId cleared by the user — release the bind so the manual Scan path owns state.device.
    state.boundAttemptId = undefined
  }

  // Handle scan trigger. NOTE: this path calls requestDevice (via scanDevices), which
  // Web Bluetooth only allows under transient activation — so the Scan trigger must be
  // driven by a live user gesture (a Button node click; activation lasts ~5s, covering
  // the next frame). A timer/autoplay-driven trigger with no recent click throws
  // NotAllowedError (caught below as an error). The bound-device path above is the
  // gesture-free route — prefer "Add Bluetooth Device" for a pre-bound device.
  if (scanEdge && !state.scanning) {
    state.scanning = true
    state.status = 'scanning'
    state.error = null

    try {
      // Build filters
      const filters: BluetoothLEScanFilter[] = []
      const optionalServices: BluetoothServiceUUID[] = []

      // Add service filter
      if (serviceFilter !== 'any' && !serviceFilter.startsWith('---')) {
        const uuid = serviceFilter === 'custom' ? customServiceUUID : serviceFilter
        if (uuid) {
          filters.push({ services: [uuid] })
          optionalServices.push(uuid)
        }
      }

      // Add name filter
      if (nameFilter) {
        if (filters.length > 0) {
          filters[0] = { ...filters[0], namePrefix: nameFilter }
        } else {
          filters.push({ namePrefix: nameFilter })
        }
      }

      // Request device
      const device = await BleAdapter.scanDevices({
        filters: filters.length > 0 ? filters : undefined,
        optionalServices,
        acceptAllDevices: filters.length === 0,
      })

      if (device) {
        state.device = device
        state.status = 'selected'
      } else {
        state.status = 'cancelled'
      }
    } catch (error) {
      state.error = error instanceof Error ? error.message : 'Scan failed'
      state.status = 'error'
    } finally {
      state.scanning = false
    }
  }

  outputs.set('device', state.device)
  outputs.set('deviceName', state.device?.name || '')
  outputs.set('deviceId', state.device?.id || '')
  outputs.set('scanning', state.scanning)
  outputs.set('status', state.status)
  outputs.set('error', state.error)

  return outputs
}

export default defineNode({ ...declaration, executor })
