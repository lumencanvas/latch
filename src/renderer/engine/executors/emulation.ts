/**
 * EmulatorJS node executor.
 *
 * The EmulatorJS container + ROM blob live in the node's Vue component, so the
 * component registers its loader and boot/stop/reset callbacks here on mount. The
 * executor drives those callbacks from the start/stop/reset trigger inlets, injects
 * controller input each frame (diffed), and exposes the emulator canvas + audio as
 * texture/audio outputs.
 */

import * as THREE from 'three'
import * as Tone from 'tone'
import type { NodeExecutorFn, ExecutionContext } from '../ExecutionEngine'
import { defineLifecycle } from '../nodeState'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { coreSpec, controllerStateToEmuInputs } from '@/services/emulation/coreMap'
import { setExcludedAudioContext, type EmulatorJSLoader } from '@/services/emulation/emulatorjs'
import type { ControllerState } from '@/services/input/controllerState'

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

interface EmulatorEntry {
  controls: EmulatorControls
  prevInputs: Map<number, Map<number, number>>
  prevTrigger: { start: boolean; stop: boolean; reset: boolean }
  texture?: THREE.Texture
  /** Allocated size of `texture` — when the frame resizes we must recreate it. */
  texW?: number
  texH?: number
  /** Intermediate 2D canvas the WebGL frame is blitted into before texturing (see below). */
  captureCanvas?: HTMLCanvasElement
  captureCtx?: CanvasRenderingContext2D
  audioSource?: MediaStreamAudioSourceNode
  audioGain?: Tone.Gain
}

const emulators = new Map<string, EmulatorEntry>()

/** Registered by the node component on mount (one stable loader per node). */
export function registerEmulatorNode(nodeId: string, controls: EmulatorControls): void {
  const existing = emulators.get(nodeId)
  if (existing && existing.controls.loader !== controls.loader) cleanupEntry(existing, false)
  emulators.set(nodeId, {
    controls,
    prevInputs: new Map(),
    prevTrigger: { start: false, stop: false, reset: false },
    texture: existing?.controls.loader === controls.loader ? existing.texture : undefined,
    texW: existing?.controls.loader === controls.loader ? existing.texW : undefined,
    texH: existing?.controls.loader === controls.loader ? existing.texH : undefined,
    captureCanvas: existing?.controls.loader === controls.loader ? existing.captureCanvas : undefined,
    captureCtx: existing?.controls.loader === controls.loader ? existing.captureCtx : undefined,
    audioSource: existing?.controls.loader === controls.loader ? existing.audioSource : undefined,
    audioGain: existing?.controls.loader === controls.loader ? existing.audioGain : undefined,
  })
}

export function unregisterEmulator(nodeId: string): void {
  const entry = emulators.get(nodeId)
  if (entry) {
    cleanupEntry(entry, true, true)
    emulators.delete(nodeId)
  }
}

/** What a node's component registered: how the Rust node drives the same emulator. */
export function emulatorControls(nodeId: string): EmulatorControls | undefined {
  return emulators.get(nodeId)?.controls
}

/**
 * The live loader for a node, if one is registered. The node component uses this
 * to RE-ADOPT a still-running emulator when it remounts after Vue Flow virtualized
 * it off-screen (instead of booting a fresh one), so the game keeps running.
 */
export function getEmulatorLoader(nodeId: string): EmulatorJSLoader | undefined {
  return emulators.get(nodeId)?.controls.loader
}

function isTrigger(v: unknown): boolean {
  return v === true || v === 1 || (typeof v === 'number' && v > 0)
}

/**
 * Copy the emulator's WebGL canvas into a per-node 2D canvas so it can be textured
 * reliably (a WebGL canvas is not a dependable cross-context texture source). Returns
 * the 2D canvas, or null if it can't be drawn this frame.
 */
function blitToCaptureCanvas(entry: EmulatorEntry, source: HTMLCanvasElement): HTMLCanvasElement | null {
  let cap = entry.captureCanvas
  if (!cap) {
    cap = document.createElement('canvas')
    entry.captureCanvas = cap
    entry.captureCtx = cap.getContext('2d') ?? undefined
  }
  const ctx = entry.captureCtx
  if (!ctx) return null
  if (cap.width !== source.width) cap.width = source.width
  if (cap.height !== source.height) cap.height = source.height
  try {
    ctx.drawImage(source, 0, 0)
  } catch {
    return null // source not yet readable (e.g. mid-teardown)
  }
  return cap
}

export const emulatorExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  // Keep LATCH's Tone context out of the emulator audio tap (idempotent, must be set
  // before the emulator's audio connects so the tap never grabs the master mix).
  setExcludedAudioContext(Tone.getContext().rawContext as unknown as BaseAudioContext)
  const entry = emulators.get(ctx.nodeId)
  if (!entry) {
    outputs.set('running', false)
    outputs.set('texture', null)
    outputs.set('audio', null)
    outputs.set('system', '')
    return outputs
  }

  const { controls } = entry
  const { loader } = controls
  const spec = coreSpec(controls.getCoreKey())

  // start/stop/reset trigger inlets → boot / teardown / reset (rising edge),
  // mirroring the node's Load/Stop/Reset buttons so the graph can drive them.
  const startNow = isTrigger(ctx.inputs.get('start'))
  const stopNow = isTrigger(ctx.inputs.get('stop'))
  const resetNow = isTrigger(ctx.inputs.get('reset'))
  if (startNow && !entry.prevTrigger.start) controls.onStart()
  if (stopNow && !entry.prevTrigger.stop) controls.onStop()
  if (resetNow && !entry.prevTrigger.reset) controls.onReset()
  entry.prevTrigger = { start: startNow, stop: stopNow, reset: resetNow }

  const ready = loader.isReady()

  // Inject each controller seat the core supports, diffing vs the previous frame.
  if (ready) {
    for (let seat = 0; seat < spec.maxPlayers; seat++) {
      const cs = ctx.inputs.get(`controller${seat}`) as ControllerState | undefined
      if (!cs || !cs.buttons) continue
      const next = controllerStateToEmuInputs(spec, cs)
      const prev = entry.prevInputs.get(seat) ?? new Map<number, number>()
      const indices = new Set<number>([...next.keys(), ...prev.keys()])
      for (const idx of indices) {
        const nv = next.get(idx) ?? 0
        if (nv !== (prev.get(idx) ?? 0)) loader.simulate(seat, idx, nv)
      }
      entry.prevInputs.set(seat, next)
    }
  }

  // Texture output from the emulator canvas.
  //
  // EmulatorJS renders to a WebGL canvas. Handing another context's WebGL canvas
  // straight to Three as a texture source is unreliable — its drawing buffer does
  // not dependably re-upload across WebGL contexts, so a wired Main Output froze on
  // the first frame even while the emulator's own on-screen canvas kept animating.
  // Blitting the frame through an intermediate 2D canvas first fixes it: drawImage
  // reads the live (preserveDrawingBuffer) content each frame, and a 2D-canvas
  // texture source re-uploads reliably on needsUpdate.
  const canvas = ready ? loader.getCanvas() : null
  if (canvas && canvas.width > 0 && canvas.height > 0) {
    const renderer = getThreeShaderRenderer()
    const frame = blitToCaptureCanvas(entry, canvas)
    if (frame) {
      // Recreate the texture whenever the frame size changes (boot, a core
      // resolution switch, a node resize). Reusing a texture across a resize makes
      // Three upload a larger canvas into smaller GPU storage — the
      // "glCopySubTextureCHROMIUM: Offset overflows texture dimensions" flood, which
      // corrupts the texture for EVERY consumer (Main Output, shaders, 3D). A fresh
      // texture forces a full reallocation at the new size.
      if (!entry.texture || entry.texW !== frame.width || entry.texH !== frame.height) {
        if (entry.texture) { try { entry.texture.dispose() } catch { /* ignore */ } }
        entry.texture = renderer.createTexture(frame)
        entry.texW = frame.width
        entry.texH = frame.height
      } else {
        renderer.updateTexture(entry.texture, frame)
      }
    }
    outputs.set('texture', entry.texture ?? null)
  } else {
    outputs.set('texture', entry.texture ?? null)
  }

  // Audio output: bridge the emulator's captured MediaStream into Tone's context once.
  if (ready && !entry.audioGain) {
    const stream = loader.getAudioStream()
    if (stream && stream.getAudioTracks().length > 0) {
      try {
        const rawCtx = Tone.getContext().rawContext as unknown as AudioContext
        const src = rawCtx.createMediaStreamSource(stream)
        const gain = new Tone.Gain(1)
        Tone.connect(src, gain)
        entry.audioSource = src
        entry.audioGain = gain
      } catch {
        /* audio bridge is best-effort */
      }
    }
  }
  outputs.set('audio', entry.audioGain ?? null)
  outputs.set('running', ready)
  outputs.set('system', spec.label)
  return outputs
}

function cleanupEntry(entry: EmulatorEntry, teardownLoader: boolean, removeHost = false): void {
  if (entry.texture) {
    try { entry.texture.dispose() } catch { /* ignore */ }
    entry.texture = undefined
  }
  entry.texW = undefined
  entry.texH = undefined
  entry.captureCanvas = undefined
  entry.captureCtx = undefined
  if (entry.audioGain) {
    try { entry.audioGain.dispose() } catch { /* ignore */ }
    entry.audioGain = undefined
  }
  if (entry.audioSource) {
    try { entry.audioSource.disconnect() } catch { /* ignore */ }
    entry.audioSource = undefined
  }
  if (teardownLoader) {
    const loader = entry.controls.loader
    try { loader.teardown() } catch { /* ignore */ }
    // Only on REAL removal (unregister / gc): remove the parked host from <body> —
    // the node component may already be unmounted (it was virtualized), so it can't
    // clean up its own host. NOT on flow stop (disposeAll), where the component is
    // still mounted and expects its host to stay docked in the node.
    if (removeHost) {
      const h = loader.getHost?.()
      if (h?.parentNode) h.parentNode.removeChild(h)
    }
  }
}

export function gcEmulationState(validNodeIds: Set<string>): void {
  for (const [id, entry] of emulators) {
    if (!validNodeIds.has(id)) {
      cleanupEntry(entry, true, true)
      emulators.delete(id)
    }
  }
}

export function disposeAllEmulationNodes(): void {
  // Tear down the running emulator(s) + free their texture/audio on flow stop, but
  // KEEP the registrations: the node components register once on mount and are kept
  // alive across views, so clearing the map here orphaned them — after a stop the
  // node had no entry and never recovered (it only re-registers on remount). The map
  // is cleaned per-node by unregisterEmulator (unmount) and gcEmulationState (removal).
  for (const entry of emulators.values()) cleanupEntry(entry, true)
}

// Self-register into the engine's generic lifecycle loop (replaces the hand-wired
// gc/disposeAll calls in ExecutionEngine). NOT a `defineNodeState` store: gc and
// disposeAll are deliberately ASYMMETRIC here — gc drops the entry + removes the host,
// disposeAll keeps the registration so a node survives flow stop→restart — which a
// store's uniform `disposeAll()` (always clears the map) cannot express.
defineLifecycle({
  label: 'emulation',
  gc: gcEmulationState,
  disposeAll: disposeAllEmulationNodes,
})
