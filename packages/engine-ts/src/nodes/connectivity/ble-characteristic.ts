import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { takePress } from '@/engine/nodePresses'
import { risingEdge } from '@/engine/trigger'
import { parseCharacteristicValue } from '@/services/ble/BleProfileRegistry'
import { BleAdapter, type BleDataFormat } from '@/services/connections/adapters/BleAdapter'
import { bleAdapters, bleCharacteristicState } from '../../shared/connectivity/shared'
import declaration from '@/registry/connectivity/ble-characteristic/node'

const executor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const deviceInput = ctx.inputs.get('device') as BluetoothDevice | null
  const boundDeviceId = (ctx.controls.get('deviceId') as string) ?? ''
  const readTrigger = ctx.inputs.get('read')
  const writeData = ctx.inputs.get('write')
  const writeTrigger = ctx.inputs.get('writeTrigger')
  const characteristicUUID = (ctx.controls.get('characteristicUUID') as string) ?? ''
  const dataFormat = (ctx.controls.get('dataFormat') as string) ?? 'auto'
  const enableNotifications = (ctx.controls.get('enableNotifications') as boolean) ?? true
  const continuous = (ctx.controls.get('continuous') as boolean) ?? false

  const outputs = new Map<string, unknown>()

  // Edge state must update EVERY frame — before the unsupported/no-device/not-connected early
  // returns — or a trigger held across a disconnect leaves wasHigh stale and the first
  // press after reconnect is lost.
  const pressed = takePress(ctx.nodeId, 'read')
  const readEdge = risingEdge(ctx.nodeId, 'read', readTrigger) || pressed
  const writeEdge = risingEdge(ctx.nodeId, 'write', writeTrigger)

  // Initialize state
  let state = bleCharacteristicState.get(ctx.nodeId)
  if (!state) {
    state = {
      subscribed: false,
      subscribedChar: '',
      value: null,
      rawValue: null,
      text: '',
      formatted: '',
      notified: false,
      properties: null,
      error: null,
      services: [],
      boundDevice: null,
      lastConnectAt: 0,
    }
    bleCharacteristicState.set(ctx.nodeId, state)
  }

  // Latch-and-clear the notified flag: report a notification that arrived since the last
  // frame, then re-arm. (Clearing it BEFORE emitting — as before — meant `notified` never
  // read true, since notifications land between frames.)
  const notified = state.notified
  state.notified = false

  const emit = (status: string) => {
    outputs.set('value', state!.value)
    outputs.set('rawValue', state!.rawValue)
    outputs.set('text', state!.text)
    outputs.set('formatted', state!.formatted)
    outputs.set('notified', notified)
    outputs.set('properties', state!.properties)
    outputs.set('error', state!.error)
    // Internal: the panel reads the discovered services + live value + status each frame.
    outputs.set('_services', state!.services)
    outputs.set('_status', status)
    outputs.set('_formatted', state!.formatted)
    outputs.set('_notified', notified)
    outputs.set('_error', state!.error)
    return outputs
  }

  if (!('bluetooth' in navigator)) {
    state.error = 'Web Bluetooth needs Chrome/Edge or the desktop app'
    return emit('unsupported')
  }

  // Resolve the device: prefer a wired `device` port; else the gesture-free `deviceId` bind
  // (direct pairing — no upstream BLE Device node needed). Mirrors ble-scanner's bind throttle.
  let resolvedDevice = deviceInput
  if (!resolvedDevice && boundDeviceId) {
    if (state.boundAttemptId !== boundDeviceId) {
      state.boundAttemptId = boundDeviceId
      state.lastBindAttempt = 0
      state.boundDevice = null
    }
    const nowB = Date.now()
    if (nowB - (state.lastBindAttempt ?? 0) >= 2000) {
      state.lastBindAttempt = nowB
      try {
        const b = await BleAdapter.getDeviceById(boundDeviceId)
        if ((b?.id ?? null) !== (state.boundDevice?.id ?? null)) state.boundDevice = b
      } catch {
        state.boundDevice = null
      }
    }
    resolvedDevice = state.boundDevice
  } else if (!boundDeviceId && state.boundAttemptId) {
    state.boundAttemptId = undefined
    state.boundDevice = null
  }

  if (!resolvedDevice) {
    state.error = boundDeviceId
      ? 'Waiting for the paired device… (is it on & in range?)'
      : 'No device — click "Pair device…" or wire a BLE Scanner/Device'
    return emit(boundDeviceId ? 'awaiting-pairing' : 'no device')
  }

  // Get or create the adapter for this device. serviceUUID is left empty so discoverServices()
  // enumerates ALL services — that's what populates the panel's service/characteristic dropdowns.
  const adapterKey = `char_${ctx.nodeId}`
  let adapter = bleAdapters.get(adapterKey)

  if (!adapter || adapter.getDeviceInfo()?.id !== resolvedDevice.id) {
    if (adapter) adapter.dispose()
    // autoReconnect:false — the executor's canConnect()-throttled loop below owns reconnection.
    // It re-runs discoverServices() on every (re)connect, which repopulates the adapter's cleared
    // service map after a drop (adapter auto-reconnect would NOT, since serviceUUID is empty →
    // doConnect skips discovery → reads/subscribes would silently fail). See muse-eeg for the rationale.
    adapter = new BleAdapter(adapterKey, {
      id: adapterKey,
      name: 'BLE Characteristic',
      protocol: 'ble',
      serviceUUID: '',
      autoConnect: false,
      autoReconnect: false,
      reconnectDelay: 2000,
      maxReconnectAttempts: 0,
    })
    // Reuse the resolved device instead of popping the native chooser again on connect.
    adapter.setDevice(resolvedDevice)
    bleAdapters.set(adapterKey, adapter)
    state.subscribed = false
    state.subscribedChar = ''
    state.services = []
    state.lastConnectAt = 0
    state.connecting = false
    state.reading = false
    state.lastSubscribeAttempt = 0
  }

  // Ensure connected. A dropped GATT link invalidates the subscription, so re-arm it so
  // notifications resubscribe after a reconnect (else they go silent). Throttled + canConnect()-
  // guarded: fires the initial connect AND retries a failed/dropped one every ~2s, without storming.
  // The connect + discovery run OFF the frame (not awaited): a GATT connect takes 1–3 s, and
  // awaiting it here froze the whole graph for that long on every (re)connect.
  if (!adapter.isConnected() || state.connecting) {
    if (!adapter.isConnected()) state.subscribed = false
    const nowC = Date.now()
    if (!state.connecting && adapter.canConnect() && nowC - state.lastConnectAt >= 2000) {
      state.lastConnectAt = nowC
      state.connecting = true
      const a = adapter
      const nodeId = ctx.nodeId
      const live = () => (bleAdapters.get(adapterKey) === a ? bleCharacteristicState.get(nodeId) : undefined)
      a.connect()
        .then(() => a.discoverServices())
        .then((services) => {
          const s = live()
          if (s) { s.services = services; s.error = null }
        })
        .catch((error: unknown) => {
          const s = live()
          if (s) s.error = error instanceof Error ? error.message : 'Connection failed'
        })
        .finally(() => {
          const s = live()
          if (s) s.connecting = false
        })
    }
    return emit(state.connecting ? 'connecting' : adapter.status)
  }

  // Determine actual data format
  const format: BleDataFormat = dataFormat === 'auto' ? 'raw' : (dataFormat as BleDataFormat)

  // Switching characteristics (via the dropdowns) must unsubscribe the old one before re-arming.
  if (state.subscribed && state.subscribedChar && state.subscribedChar !== characteristicUUID) {
    adapter.unsubscribeFromNotifications(state.subscribedChar).catch(() => {})
    state.subscribed = false
    state.subscribedChar = ''
  }

  // What the chosen characteristic can do, once discovered (null before, or for an unknown one).
  const props = characteristicUUID ? adapter.getCharacteristicProperties(characteristicUUID) : null
  // Notifications are on by default, and most characteristics can't notify: one that can't used
  // to be tried every 2 s for good, with a console warning each time.
  const canNotify = !props || props.notify || props.indicate

  // Subscribe to notifications if enabled, a characteristic is chosen, and not yet subscribed.
  const nowS = Date.now()
  if (enableNotifications && characteristicUUID && canNotify && !state.subscribed && nowS - (state.lastSubscribeAttempt ?? 0) >= 2000) {
    state.lastSubscribeAttempt = nowS
    try {
      await adapter.subscribeToNotifications(
        characteristicUUID,
        (_value, raw) => {
          const charState = bleCharacteristicState.get(ctx.nodeId)
          if (charState) {
            const parsed = parseCharacteristicValue(characteristicUUID, raw)
            charState.value = parsed.value
            // Honour the DataView's window — a notification value can be a slice of a larger buffer.
            charState.rawValue = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
            charState.text = typeof parsed.value === 'string' ? parsed.value : JSON.stringify(parsed.value)
            charState.formatted = parsed.formatted
            charState.notified = true
          }
        },
        format
      )
      state.subscribed = true
      state.subscribedChar = characteristicUUID
      state.error = null
    } catch (error) {
      console.warn('[BLE Characteristic] Could not subscribe to notifications:', error)
      // It used to go only to the console: the node just never notified.
      state.error = `Couldn't start notifications: ${error instanceof Error ? error.message : String(error)}`
    }
  }

  // Handle read trigger / continuous (readEdge is the panel's Read button too). Edge-detect the wired
  // `readTrigger` (a held-high trigger must not issue a GATT read every frame); `continuous`
  // stays per-frame by design.
  const hasReadTrigger = readEdge || continuous

  if (hasReadTrigger && characteristicUUID && !state.reading) {
    // Off-frame (not awaited) with an in-flight guard: `continuous` used to block every frame
    // on a GATT round-trip (~10–50 ms), dragging the whole graph down to BLE latency.
    state.reading = true
    const uuid = characteristicUUID
    // Same staleness guard as the connect path: if the adapter was swapped (device changed) or
    // the node disposed while this read was in flight, drop the result — and don't clear the
    // NEW adapter's `reading` flag.
    const a = adapter
    const nodeId = ctx.nodeId
    const live = () => (bleAdapters.get(adapterKey) === a ? bleCharacteristicState.get(nodeId) : undefined)
    a.readCharacteristicRaw(uuid)
      .then((raw) => {
        const s = live()
        if (!s) return
        // Decode via the SAME profile parser the notification path uses, so a read and a
        // notification of the same characteristic agree.
        const parsed = parseCharacteristicValue(uuid, raw)
        s.value = parsed.value
        s.rawValue = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
        s.text = typeof parsed.value === 'string' ? parsed.value : JSON.stringify(parsed.value)
        s.formatted = parsed.formatted
        s.error = null
      })
      .catch((error: unknown) => {
        const s = live()
        if (s) s.error = error instanceof Error ? error.message : 'Read failed'
      })
      .finally(() => {
        const s = live()
        if (s) s.reading = false
      })
  }

  // Handle write trigger — RISING edge only (a held-high trigger must not write to the
  // GATT characteristic 60×/s; that floods the device and drains its battery).
  const hasWriteTrigger = writeEdge

  if (hasWriteTrigger && characteristicUUID && writeData !== undefined) {
    try {
      await adapter.writeCharacteristic(characteristicUUID, writeData as ArrayBuffer | Uint8Array | number | string, format)
      state.error = null
    } catch (error) {
      state.error = error instanceof Error ? error.message : 'Write failed'
    }
  }

  // The chosen characteristic's GATT properties (read/write/notify/…). They used to stay those of
  // the last characteristic that had any.
  state.properties = props

  return emit('connected')
}

export default defineNode({ ...declaration, executor })
