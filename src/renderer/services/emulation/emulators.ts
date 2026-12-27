/**
 * The Emulator nodes' emulators. EmulatorJS's container and the ROM live in the node's Vue
 * component, so it registers its loader and its Load, Stop and Reset here on mount, for whichever
 * engine runs the node.
 */
import { defineLifecycle } from '@/engine/nodeState'
import type { EmulatorJSLoader } from './emulatorjs'

/** The control surface a node component registers so triggers can drive it. */
export interface EmulatorControls {
  loader: EmulatorJSLoader
  /** Current resolved core key (reactive — follows the ROM/system selection). */
  getCoreKey: () => string
  /** Boot (Load) the emulator with the current ROM. */
  onStart: () => void
  /** Tear the emulator down. */
  onStop: () => void
  /** Reset the running game. */
  onReset: () => void
}

const emulators = new Map<string, EmulatorControls>()

/** Registered by the node component on mount (one stable loader per node). */
export function registerEmulatorNode(nodeId: string, controls: EmulatorControls): void {
  emulators.set(nodeId, controls)
}

export function unregisterEmulator(nodeId: string): void {
  const controls = emulators.get(nodeId)
  if (!controls) return
  teardown(controls, true)
  emulators.delete(nodeId)
}

/** What a node's component registered. */
export function emulatorControls(nodeId: string): EmulatorControls | undefined {
  return emulators.get(nodeId)
}

/**
 * The live loader for a node, if one is registered. The node component uses this
 * to RE-ADOPT a still-running emulator when it remounts after Vue Flow virtualized
 * it off-screen (instead of booting a fresh one), so the game keeps running.
 */
export function getEmulatorLoader(nodeId: string): EmulatorJSLoader | undefined {
  return emulators.get(nodeId)?.loader
}

function teardown({ loader }: EmulatorControls, removeHost = false): void {
  try { loader.teardown() } catch { /* ignore */ }
  // Only on REAL removal (unregister / gc): remove the parked host from <body> —
  // the node component may already be unmounted (it was virtualized), so it can't
  // clean up its own host. NOT on flow stop (disposeAll), where the component is
  // still mounted and expects its host to stay docked in the node.
  if (removeHost) loader.getHost?.()?.remove()
}

export function gcEmulationState(validNodeIds: Set<string>): void {
  for (const id of [...emulators.keys()]) if (!validNodeIds.has(id)) unregisterEmulator(id)
}

/**
 * Stop: every game ends, but the registrations stay. The components register once, on mount, and
 * outlive a Stop: cleared here, a node had no emulator until it was mounted again.
 */
export function disposeAllEmulationNodes(): void {
  for (const controls of emulators.values()) teardown(controls)
}

// Not a `defineNodeState` store: its `disposeAll` would clear the registrations too.
defineLifecycle({ label: 'emulation', gc: gcEmulationState, disposeAll: disposeAllEmulationNodes })
