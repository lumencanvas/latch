import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineLifecycle } from '@/engine/nodeState'
import { MuseAdapter } from '../../services/connections/adapters/MuseAdapter'
import type { MuseSnapshot } from '@/services/ble/muse/museSignal'
import {
  MUSE_CHANNELS,
  MUSE_BANDS,
  MUSE_FS,
  relativeBandPowers,
  type MuseBand,
} from '@/services/ble/muse/museSignal'
import type { EegBlock } from '../../services/eeg/eegBlock'
import declaration from '@/registry/connectivity/muse-eeg/node'

// ── Co-located per-node state + lifecycle (leak-prone: owns a live GATT adapter) ──
interface MuseState {
  adapter: MuseAdapter | null
  deviceId: string
  preset: string
  /** Last connect() attempt (ms) — throttles retries so a failed/dropped link re-dials, not per-frame. */
  lastConnectAt: number
  status: string
  error: string | null
}
const museState = new Map<string, MuseState>()

function disposeMuse(nodeId: string): void {
  const s = museState.get(nodeId)
  if (s?.adapter) s.adapter.dispose()
  museState.delete(nodeId)
}
defineLifecycle({
  label: 'muse-eeg',
  gc: (valid: Set<string>) => {
    for (const id of museState.keys()) if (!valid.has(id)) disposeMuse(id)
  },
  disposeAll: () => {
    for (const id of Array.from(museState.keys())) disposeMuse(id)
  },
})

const IDLE_SNAPSHOT: MuseSnapshot = {
  channels: { TP9: 0, AF7: 0, AF8: 0, TP10: 0 },
  bands: { delta: 0, theta: 0, alpha: 0, beta: 0, gamma: 0 },
  perChannel: {
    TP9: { delta: 0, theta: 0, alpha: 0, beta: 0, gamma: 0 },
    AF7: { delta: 0, theta: 0, alpha: 0, beta: 0, gamma: 0 },
    AF8: { delta: 0, theta: 0, alpha: 0, beta: 0, gamma: 0 },
    TP10: { delta: 0, theta: 0, alpha: 0, beta: 0, gamma: 0 },
  },
  contact: { TP9: 0, AF7: 0, AF8: 0, TP10: 0 },
  focus: 0,
  calm: 0,
  battery: null,
}

const executor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const deviceId = (ctx.controls.get('deviceId') as string) ?? ''
  const preset = (ctx.controls.get('preset') as string) ?? 'p50'
  const blinkThreshold = (ctx.controls.get('blinkThreshold') as number) ?? 110
  const clenchThreshold = (ctx.controls.get('clenchThreshold') as number) ?? 3
  const bandMode = (ctx.controls.get('bandMode') as string) ?? 'absolute'

  const outputs = new Map<string, unknown>()
  const emit = (snapshot: MuseSnapshot, status: string, error: string | null, blink = false, clench = false, eeg: EegBlock | null = null) => {
    const rel = bandMode === 'relative'
    const bands = rel ? relativeBandPowers(snapshot.bands) : snapshot.bands
    // Keep per-channel bands consistent with the aggregate under the selected mode.
    const perChannel = rel
      ? MUSE_CHANNELS.reduce((acc, ch) => { acc[ch] = relativeBandPowers(snapshot.perChannel[ch]); return acc }, {} as MuseSnapshot['perChannel'])
      : snapshot.perChannel
    for (const ch of MUSE_CHANNELS) outputs.set(ch, snapshot.channels[ch])
    for (const b of MUSE_BANDS) outputs.set(b.name, bands[b.name as MuseBand])
    outputs.set('focus', snapshot.focus)
    outputs.set('calm', snapshot.calm)
    outputs.set('blink', blink)
    outputs.set('clench', clench)
    outputs.set('contact', snapshot.contact)
    outputs.set('battery', snapshot.battery)
    outputs.set('eeg', eeg)
    // Internal: the head-map NodeView reads the full snapshot + status each frame.
    outputs.set('_snapshot', { ...snapshot, bands, perChannel })
    outputs.set('_status', status)
    outputs.set('_error', error)
    return outputs
  }

  let state = museState.get(ctx.nodeId)
  if (!state) {
    state = { adapter: null, deviceId: '', preset, lastConnectAt: 0, status: 'idle', error: null }
    museState.set(ctx.nodeId, state)
  }

  // Web Bluetooth is Chromium-only (absent in Safari/Firefox). Feature-detect up
  // front so the node reports "unsupported" with guidance instead of failing with a
  // confusing connect error deep in the adapter (ble-scanner already does this).
  if (!('bluetooth' in navigator)) {
    return emit(IDLE_SNAPSHOT, 'unsupported', 'Web Bluetooth needs Chrome/Edge or the desktop app')
  }

  if (!deviceId) {
    if (state.adapter) { disposeMuse(ctx.nodeId); museState.set(ctx.nodeId, { adapter: null, deviceId: '', preset, lastConnectAt: 0, status: 'no device', error: null }) }
    return emit(IDLE_SNAPSHOT, 'no device', 'No device — click "Pair device…" to connect a Muse')
  }

  // (Re)create the adapter when the bound device or preset changes.
  if (!state.adapter || state.deviceId !== deviceId || state.preset !== preset) {
    if (state.adapter) state.adapter.dispose()
    state.adapter = new MuseAdapter(
      ctx.nodeId,
      // autoReconnect:false — the executor's canConnect()-throttled loop below is the
      // SINGLE reconnect owner. With adapter autoReconnect on, a drop lands the machine
      // in 'reconnecting' (never left across a frame), making the executor retry
      // unreachable; false leaves it in 'error', from which the executor re-dials.
      { id: ctx.nodeId, name: 'Muse', protocol: 'ble', deviceId, preset, autoConnect: false, autoReconnect: false, reconnectDelay: 2000, maxReconnectAttempts: 0 },
      blinkThreshold,
      clenchThreshold,
    )
    state.deviceId = deviceId
    state.preset = preset
    state.lastConnectAt = 0
    state.error = null
  }

  const adapter = state.adapter
  adapter.setThresholds(blinkThreshold, clenchThreshold)

  // Gesture-free connect, throttled + state-machine-guarded: canConnect() is true only from
  // idle/disconnected/error (never while connecting/reconnecting/connected), so this both
  // fires the initial connect AND retries a failed/dropped one every ~2 s — without storming.
  const now = Date.now()
  if (adapter.canConnect() && now - state.lastConnectAt >= 2000) {
    state.lastConnectAt = now
    const a = adapter
    a.connect().catch((e) => {
      const s = museState.get(ctx.nodeId)
      if (s && s.adapter === a) s.error = e instanceof Error ? e.message : 'Connection failed'
    })
  }

  if (adapter.status !== 'connected') {
    // Drain any pulse set on the final connected frame so it isn't replayed after a reconnect.
    adapter.takeBlink()
    adapter.takeClench()
    adapter.takeSamples()
    return emit(IDLE_SNAPSHOT, adapter.status, state.error)
  }

  // Connected: an earlier failure is over. It used to stay, and show again after a later drop.
  state.error = null
  const snapshot = adapter.getSnapshot()
  const eeg: EegBlock = { kind: 'eeg', fs: MUSE_FS, channels: [...MUSE_CHANNELS], data: adapter.takeSamples() }
  return emit(snapshot, 'connected', null, adapter.takeBlink(), adapter.takeClench(), eeg)
}

export default defineNode({ ...declaration, executor })
