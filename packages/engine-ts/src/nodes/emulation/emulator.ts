/**
 * Emulator: its Start, Stop and Reset inlets press the component's buttons, each controller's input
 * is injected each frame (what changed), and the game's canvas and sound come out as a texture and
 * audio.
 */
import * as THREE from 'three'
import * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { controllerStateToEmuInputs, coreSpec } from '@/services/emulation/coreMap'
import { setExcludedAudioContext, type EmulatorJSLoader } from '@/services/emulation/emulatorjs'
import { emulatorControls } from '@/services/emulation/emulators'
import type { ControllerState } from '@/services/input/controllerState'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import declaration from '@/registry/emulation/emulator/node'

/** What a node takes from its emulator. */
interface EmulatorTap {
  loader: EmulatorJSLoader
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

const taps = defineNodeState<EmulatorTap>({
  label: 'emulator-taps',
  dispose: (tap) => {
    try { tap.texture?.dispose() } catch { /* ignore */ }
    try { tap.audioGain?.dispose() } catch { /* ignore */ }
    try { tap.audioSource?.disconnect() } catch { /* ignore */ }
  },
})

function isTrigger(v: unknown): boolean {
  return v === true || v === 1 || (typeof v === 'number' && v > 0)
}

/**
 * Copy the emulator's WebGL canvas into a per-node 2D canvas so it can be textured
 * reliably (a WebGL canvas is not a dependable cross-context texture source). Returns
 * the 2D canvas, or null if it can't be drawn this frame.
 */
function blitToCaptureCanvas(tap: EmulatorTap, source: HTMLCanvasElement): HTMLCanvasElement | null {
  let cap = tap.captureCanvas
  if (!cap) {
    cap = document.createElement('canvas')
    tap.captureCanvas = cap
    tap.captureCtx = cap.getContext('2d') ?? undefined
  }
  const ctx = tap.captureCtx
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

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  // Keep LATCH's Tone context out of the emulator audio tap (idempotent, must be set
  // before the emulator's audio connects so the tap never grabs the master mix).
  setExcludedAudioContext(Tone.getContext().rawContext as unknown as BaseAudioContext)
  const controls = emulatorControls(ctx.nodeId)
  if (!controls) {
    taps.delete(ctx.nodeId)
    outputs.set('running', false)
    outputs.set('texture', null)
    outputs.set('audio', null)
    outputs.set('system', '')
    return outputs
  }

  const { loader } = controls
  let tap = taps.get(ctx.nodeId)
  if (tap && tap.loader !== loader) taps.delete(ctx.nodeId) // another emulator's
  tap = taps.getOrCreate(ctx.nodeId, () => ({ loader, prevInputs: new Map(), prevTrigger: { start: false, stop: false, reset: false } }))
  const spec = coreSpec(controls.getCoreKey())

  // start/stop/reset trigger inlets → boot / teardown / reset (rising edge),
  // mirroring the node's Load/Stop/Reset buttons so the graph can drive them.
  const startNow = isTrigger(ctx.inputs.get('start'))
  const stopNow = isTrigger(ctx.inputs.get('stop'))
  const resetNow = isTrigger(ctx.inputs.get('reset'))
  if (startNow && !tap.prevTrigger.start) controls.onStart()
  if (stopNow && !tap.prevTrigger.stop) controls.onStop()
  if (resetNow && !tap.prevTrigger.reset) controls.onReset()
  tap.prevTrigger = { start: startNow, stop: stopNow, reset: resetNow }

  const ready = loader.isReady()

  // Inject each controller seat the core supports, diffing vs the previous frame.
  if (ready) {
    for (let seat = 0; seat < spec.maxPlayers; seat++) {
      const cs = ctx.inputs.get(`controller${seat}`) as ControllerState | undefined
      if (!cs || !cs.buttons) continue
      const next = controllerStateToEmuInputs(spec, cs)
      const prev = tap.prevInputs.get(seat) ?? new Map<number, number>()
      const indices = new Set<number>([...next.keys(), ...prev.keys()])
      for (const idx of indices) {
        const nv = next.get(idx) ?? 0
        if (nv !== (prev.get(idx) ?? 0)) loader.simulate(seat, idx, nv)
      }
      tap.prevInputs.set(seat, next)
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
    const frame = blitToCaptureCanvas(tap, canvas)
    if (frame) {
      // Recreate the texture whenever the frame size changes (boot, a core
      // resolution switch, a node resize). Reusing a texture across a resize makes
      // Three upload a larger canvas into smaller GPU storage — the
      // "glCopySubTextureCHROMIUM: Offset overflows texture dimensions" flood, which
      // corrupts the texture for EVERY consumer (Main Output, shaders, 3D). A fresh
      // texture forces a full reallocation at the new size.
      if (!tap.texture || tap.texW !== frame.width || tap.texH !== frame.height) {
        if (tap.texture) { try { tap.texture.dispose() } catch { /* ignore */ } }
        tap.texture = renderer.createTexture(frame)
        tap.texW = frame.width
        tap.texH = frame.height
      } else {
        renderer.updateTexture(tap.texture, frame)
      }
    }
    outputs.set('texture', tap.texture ?? null)
  } else {
    outputs.set('texture', tap.texture ?? null)
  }

  // Audio output: bridge the emulator's captured MediaStream into Tone's context once.
  if (ready && !tap.audioGain) {
    const stream = loader.getAudioStream()
    if (stream && stream.getAudioTracks().length > 0) {
      try {
        const rawCtx = Tone.getContext().rawContext as unknown as AudioContext
        const src = rawCtx.createMediaStreamSource(stream)
        const gain = new Tone.Gain(1)
        Tone.connect(src, gain)
        tap.audioSource = src
        tap.audioGain = gain
      } catch {
        /* audio bridge is best-effort */
      }
    }
  }
  outputs.set('audio', tap.audioGain ?? null)
  outputs.set('running', ready)
  outputs.set('system', spec.label)
  return outputs
}

export default defineNode({ ...declaration, executor })
