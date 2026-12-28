/**
 * What the page needs of textures before anything draws: telling one from other values, and
 * drawing one on a canvas. three.js itself comes with the engine, so nothing here brings it in.
 */
import type { Object3D, Texture } from 'three'

export const isTexture = (v: unknown): v is Texture => (v as Texture | null)?.isTexture === true
export const isObject3D = (v: unknown): v is Object3D => (v as Object3D | null)?.isObject3D === true

let shaders: typeof import('./ThreeShaderRenderer') | null = null
const loadShaders = async () => (shaders ??= await import('./ThreeShaderRenderer'))

/** `texture` drawn over the whole of `canvas`. */
export async function drawTexture(texture: Texture, canvas: HTMLCanvasElement): Promise<void> {
  const { getThreeShaderRenderer } = await loadShaders()
  getThreeShaderRenderer().renderToCanvas(texture, canvas)
}

/** The same at once, for something drawn every frame: false (nothing drawn) until the renderer is here. */
export function drawTextureNow(texture: Texture, canvas: HTMLCanvasElement): boolean {
  if (shaders) shaders.getThreeShaderRenderer().renderToCanvas(texture, canvas)
  else void loadShaders()
  return shaders !== null
}
