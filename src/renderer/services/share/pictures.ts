/**
 * Pictures shared with the other apps on this computer (Syphon on a Mac, Spout on Windows), for the
 * Syphon / Spout nodes. A page can reach neither: the desktop app's main process passes them to
 * `latch share` (src/main/share.ts), and each ask waits for its answer before the next, so a slow
 * program costs pictures and never the frame.
 */
import type * as THREE from 'three'
import { updateOutputSurface } from '@/services/output/frames'
import { disposeOutputSurface, peekOutputSurface } from '@/services/output/surface'

export interface ShareAsk { name: string; flip: boolean }
export interface ReceiveAsk { source: string; flip: boolean }
export interface SharedPicture { image: HTMLCanvasElement; width: number; height: number }

const NOT_HERE = 'Sharing pictures with other apps needs the desktop app, on a Mac (Syphon) or Windows (Spout)'

const api = () => window.electronAPI?.share

interface Sharing { busy: boolean; looking: boolean; error: string | null }
interface Receiving { source: string; busy: boolean; canvas: HTMLCanvasElement; here: boolean; error: string | null }

const sharing = new Map<string, Sharing>()
const receiving = new Map<string, Receiving>()

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** The canvas's pixels, RGBA, the top row first, without holding the page up for the GPU. */
async function pixelsOf(canvas: HTMLCanvasElement): Promise<{ width: number; height: number; pixels: Uint8Array }> {
  const frame = new VideoFrame(canvas, { timestamp: 0 })
  try {
    const { displayWidth: width, displayHeight: height } = frame
    const pixels = new Uint8Array(width * height * 4)
    await frame.copyTo(pixels, { format: 'RGBA', layout: [{ offset: 0, stride: width * 4 }] } as VideoFrameCopyToOptions)
    return { width, height, pixels }
  } finally {
    frame.close()
  }
}

async function send(node: string, state: Sharing, ask: ShareAsk): Promise<void> {
  state.busy = true
  try {
    const surface = peekOutputSurface(node)
    // Nobody looking: asked again without a picture, until somebody does.
    const picture = state.looking && surface?.hasFrame ? await pixelsOf(surface.canvas) : null
    // Let go of meanwhile: asking now would share it again.
    if (sharing.get(node) !== state) return
    const said = await api()!.send(node, ask.name, ask.flip, picture)
    state.looking = said.looking === true
    state.error = said.error ?? null
  } catch (e) {
    state.error = messageOf(e)
  } finally {
    state.busy = false
  }
}

/**
 * Shares `texture` as `ask` says, once a frame; `null` shares nothing any more. Returns what's
 * wrong, or null.
 */
export function sharePicture(node: string, ask: ShareAsk | null, texture: THREE.Texture | null): string | null {
  if (!ask) {
    if (sharing.delete(node)) {
      disposeOutputSurface(node)
      void api()?.drop(node)
    }
    return null
  }
  if (!api()) return NOT_HERE
  let state = sharing.get(node)
  if (!state) sharing.set(node, (state = { busy: false, looking: false, error: null }))
  if (!state.busy) {
    if (state.looking || !texture) updateOutputSurface(node, texture)
    void send(node, state, ask)
  }
  return state.error
}

async function receive(node: string, state: Receiving, ask: ReceiveAsk): Promise<void> {
  state.busy = true
  try {
    const said = await api()!.receive(node, ask.source, ask.flip)
    if (receiving.get(node) !== state) return
    state.error = said.error ?? null
    state.here = said.here === true
    if (said.picture) {
      const { width, height, pixels } = said.picture
      if (state.canvas.width !== width) state.canvas.width = width
      if (state.canvas.height !== height) state.canvas.height = height
      const rgba = new Uint8ClampedArray(pixels.buffer as ArrayBuffer, pixels.byteOffset, pixels.byteLength)
      state.canvas.getContext('2d')?.putImageData(new ImageData(rgba, width, height), 0, 0)
    }
  } catch (e) {
    state.error = messageOf(e)
    state.here = false
  } finally {
    state.busy = false
  }
}

/** The picture `ask` names, as it last came: null until it does. `null` asked lets go of it. */
export function sharedPicture(node: string, ask: ReceiveAsk | null): { picture: SharedPicture | null; error: string | null } {
  let state = receiving.get(node)
  if (!ask) {
    if (state) {
      receiving.delete(node)
      state.canvas.width = state.canvas.height = 0
      void api()?.drop(node)
    }
    return { picture: null, error: null }
  }
  if (!api()) return { picture: null, error: NOT_HERE }
  if (state?.source !== ask.source) {
    // Another source's last picture isn't this one's.
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 0
    receiving.set(node, (state = { source: ask.source, busy: false, canvas, here: false, error: null }))
  }
  if (!state.busy) void receive(node, state, ask)
  const { canvas, here, error } = state
  return { picture: here && canvas.width > 0 ? { image: canvas, width: canvas.width, height: canvas.height } : null, error }
}
