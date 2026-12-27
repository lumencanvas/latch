/**
 * Output surfaces (node parity plan, E9): one full-resolution canvas per output (a Main Output
 * node), filled once per engine frame by a GPU blit of the output's texture. Everything that
 * shows or captures the output reads this canvas: Main Output's preview, the Control Panel's
 * tile, and later output windows and the recorder. It lives here, not in a component, so it
 * survives the preview unmounting (scrolled off the canvas) and Stop (it keeps the last frame),
 * and is freed only when its node is deleted.
 */
import type * as THREE from 'three'
import { defineLifecycle } from '@/engine/nodeState'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'

export interface OutputSurface {
  readonly id: string
  /** Full-resolution, never attached to the DOM. */
  readonly canvas: HTMLCanvasElement
  /** False until the first frame, and when the output's input is disconnected. */
  hasFrame: boolean
  /** Increments on every change. */
  version: number
}

type Listener = (surface: OutputSurface) => void

const surfaces = new Map<string, OutputSurface>()
/** The output that drew most recently (what Record Video records when nothing is wired). */
let latestId: string | null = null
const listeners = new Map<string, Set<Listener>>()

export function getOutputSurface(id: string): OutputSurface {
  let surface = surfaces.get(id)
  if (!surface) {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    surface = { id, canvas, hasFrame: false, version: 0 }
    surfaces.set(id, surface)
  }
  return surface
}

export function peekOutputSurface(id: string): OutputSurface | undefined {
  return surfaces.get(id)
}

/** The surface that most recently received a frame, if it still has one. */
export function latestOutputSurface(): OutputSurface | undefined {
  const s = latestId ? surfaces.get(latestId) : undefined
  return s?.hasFrame ? s : undefined
}

function notify(surface: OutputSurface): void {
  for (const fn of listeners.get(surface.id) ?? []) {
    try {
      fn(surface)
    } catch (err) {
      console.warn('[output] surface listener failed', err)
    }
  }
}

/**
 * Fill the surface from this frame's texture; `null` marks it as having no input. Called by the
 * output's executor once per engine frame.
 */
export function updateOutputSurface(id: string, texture: THREE.Texture | null): void {
  const surface = getOutputSurface(id)
  if (!texture) {
    if (!surface.hasFrame) return
    surface.hasFrame = false
  } else {
    if (!getThreeShaderRenderer().blitToCanvas(texture, surface.canvas)) return
    surface.hasFrame = true
    latestId = id
  }
  surface.version++
  notify(surface)
}

/** Called after every change to the surface. Returns an unsubscribe function. */
export function subscribeOutputSurface(id: string, fn: Listener): () => void {
  let set = listeners.get(id)
  if (!set) {
    set = new Set()
    listeners.set(id, set)
  }
  set.add(fn)
  return () => {
    set!.delete(fn)
    if (set!.size === 0 && listeners.get(id) === set) listeners.delete(id)
  }
}

/**
 * Draw a surface into a display canvas, scaled to fill it, or a "No Input" card when it has no
 * frame. A cheap 2D copy: the GPU work happened once, in `updateOutputSurface`.
 */
export function drawOutputSurface(id: string, target: HTMLCanvasElement, placeholderScale = 1): void {
  const ctx = target.getContext('2d')
  if (!ctx) return
  const surface = surfaces.get(id)
  if (surface?.hasFrame) {
    ctx.clearRect(0, 0, target.width, target.height)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(surface.canvas, 0, 0, target.width, target.height)
    return
  }
  ctx.fillStyle = '#1a1a1a'
  ctx.fillRect(0, 0, target.width, target.height)
  ctx.fillStyle = '#999' // canvas-drawn placeholder: #999 on #1a1a1a meets contrast (literal by necessity)
  ctx.font = `${14 * placeholderScale}px monospace`
  ctx.textAlign = 'center'
  ctx.fillText('No Input', target.width / 2, target.height / 2)
}

export function disposeOutputSurface(id: string): void {
  const surface = surfaces.get(id)
  if (!surface) return
  surfaces.delete(id)
  if (latestId === id) latestId = null
  // Release the backing store now rather than at GC.
  surface.canvas.width = 0
  surface.canvas.height = 0
  surface.hasFrame = false
  surface.version++
  notify(surface)
  listeners.delete(id)
}

/** Free the surfaces of deleted outputs (they survive Stop on purpose). */
export function gcOutputSurfaces(validNodeIds: Set<string>): void {
  for (const id of [...surfaces.keys()]) {
    if (!validNodeIds.has(id)) disposeOutputSurface(id)
  }
}

defineLifecycle({ label: 'output-surface', gc: gcOutputSurfaces })
