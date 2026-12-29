/**
 * The page's shader renderer and 2D canvases, for the Rust nodes: what `ThreeShaderRenderer` and a
 * node's own canvas are to a TypeScript one. The renderer is the page's one (its textures are the
 * ones TypeScript nodes, the outputs and the previews draw); the shaders, canvases and pixel
 * readers the Rust nodes make are kept here by number.
 *
 * A 2D canvas is drawn by the calls a node lists (`latch_core::canvas::Op`, as `[name, ...args]`).
 */
import * as THREE from 'three'
import { convertToImageData } from '@/services/visual/imageData'
import { drawableOf } from '@/registry/visual/overlayCanvas'
import { createAsyncReader, type AsyncReader } from '@/services/visual/readback'
import { getThreeShaderRenderer, type CompiledShaderMaterial } from '@/services/visual/ThreeShaderRenderer'

type Canvas2D = HTMLCanvasElement | OffscreenCanvas
interface Surface {
  canvas: Canvas2D
  ctx: CanvasRenderingContext2D
  owner: string
  texture: THREE.Texture | null
  /** Where a texture with no picture of its own (a render's) is read back to be drawn. */
  scratch: HTMLCanvasElement | null
}
type CanvasCall = [name: string, ...args: unknown[]]
/** `[name, GLSL type, value]`. */
type UniformSet = [string, string, unknown]
/** `[name, GLSL type, default, count]`. */
type UniformDef = [string, string, unknown, number | undefined]
type Renderer = ReturnType<typeof getThreeShaderRenderer>

/** An input's picture size: a camera's texture is as big as its video. */
function sizeOf(texture: THREE.Texture): [number, number] {
  const image = texture.image as { width?: number; height?: number; videoWidth?: number; videoHeight?: number } | null | undefined
  return [image?.videoWidth || image?.width || 0, image?.videoHeight || image?.height || 0]
}

export class GfxHost {
  private readonly shaders = new Map<number, CompiledShaderMaterial>()
  /** The renderer's shared effect materials by the number each was given. */
  private readonly effects = new WeakMap<CompiledShaderMaterial, number>()
  private readonly canvases = new Map<number, Surface>()
  private readonly named = new Map<string, number>()
  private readonly readers = new Map<number, AsyncReader>()
  private made = 0
  /** What {@link textureData} draws on, until Stop. */
  private scratch: HTMLCanvasElement | null = null

  /** `drawn`: a picture has been drawn on a canvas (a decoded video frame is let go then). */
  constructor(private readonly drawn: (source: unknown) => void = () => {}) {}

  setTime(time: number): void {
    getThreeShaderRenderer().setTime(time)
  }

  // Shaders. A compile answers the shader's number, or the message it failed with.

  private keep(compiled: CompiledShaderMaterial | { error: string }): number | string {
    if ('error' in compiled) return compiled.error
    this.shaders.set(++this.made, compiled)
    return this.made
  }

  compile(code: string, vertex: string | undefined, shadertoy: boolean, defs: UniformDef[]): number | string {
    const given = defs.map(([name, type, value, count]) => ({ name, type, default: value, count }))
    return this.keep(getThreeShaderRenderer().compileShader(code, vertex, shadertoy, given as Parameters<Renderer['compileShader']>[3]))
  }

  /** The material every node shares under `key`: the renderer keeps it for the session. */
  effect(key: string, code: string): number | string {
    const renderer = getThreeShaderRenderer()
    const compiled = renderer.getEffectShader(key) ?? renderer.compileEffectShader(code, key)
    const known = 'error' in compiled ? undefined : this.effects.get(compiled)
    if (known !== undefined) return known
    const made = this.keep(compiled)
    if (typeof made === 'number' && !('error' in compiled)) this.effects.set(compiled, made)
    return made
  }

  /** Throws the browser's own message for a uniform the material doesn't have. */
  setUniform(shader: number, name: string, v: unknown[]): void {
    const uniforms = this.shaders.get(shader)?.uniforms as Record<string, { value: { set(...v: unknown[]): void } | unknown }>
    if (v.length === 1) uniforms[name].value = v[0]
    else (uniforms[name].value as { set(...v: unknown[]): void }).set(...v)
  }

  render(shader: number, uniforms: UniformSet[], id: string, width?: number, height?: number): THREE.Texture | null {
    const compiled = this.shaders.get(shader)
    if (!compiled) return null
    const given = uniforms.map(([name, type, value]) => ({ name, type, value }))
    return getThreeShaderRenderer().render(compiled, given as Parameters<Renderer['render']>[1], id, width, height)
  }

  free(shader: number): void {
    this.shaders.get(shader)?.material.dispose()
    this.shaders.delete(shader)
  }

  // Render targets and reading them back.

  gcRenderTargets(owned: (renderId: string) => boolean): void {
    getThreeShaderRenderer().gcRenderTargets(owned)
  }

  deleteRenderTarget(id: string): void {
    getThreeShaderRenderer().deleteRenderTarget(id)
  }

  renderTarget(id: string, width: number, height: number): THREE.WebGLRenderTarget | null {
    return getThreeShaderRenderer().getRenderTarget(id, width, height)
  }

  reader(width: number, height: number): number {
    this.readers.set(++this.made, createAsyncReader(getThreeShaderRenderer().getWebGLRenderer(), width, height))
    return this.made
  }

  readerRead(reader: number, target: THREE.WebGLRenderTarget): void {
    this.readers.get(reader)?.read(target)
  }

  readerPoll(reader: number): Uint8Array | null {
    return this.readers.get(reader)?.poll() ?? null
  }

  readerFree(reader: number): void {
    this.readers.get(reader)?.dispose()
    this.readers.delete(reader)
  }

  // Textures.

  textureSize(texture: unknown): [number, number] | null {
    return texture instanceof THREE.Texture ? sizeOf(texture) : null
  }

  textureVideo(texture: unknown): HTMLVideoElement | null {
    const image: unknown = texture instanceof THREE.Texture ? texture.image : null
    return typeof HTMLVideoElement !== 'undefined' && image instanceof HTMLVideoElement ? image : null
  }

  textureVersion(texture: unknown): number {
    return texture instanceof THREE.Texture ? texture.version : 0
  }

  isRenderTarget(texture: unknown): boolean {
    return texture instanceof THREE.Texture && texture.isRenderTargetTexture === true
  }

  /** Its picture, drawn at its own size and read. */
  texturePixels(texture: unknown): ImageData | null {
    return convertToImageData(texture)
  }

  /** Its picture drawn at this size, whatever its own. */
  textureData(texture: THREE.Texture, width: number, height: number): ImageData {
    const canvas = (this.scratch ??= document.createElement('canvas'))
    canvas.width = width
    canvas.height = height
    getThreeShaderRenderer().renderToCanvas(texture, canvas)
    return canvas.getContext('2d')!.getImageData(0, 0, width, height)
  }

  dataTexture(owner: string, width: number, height: number, rgba: Uint8Array): THREE.Texture {
    return getThreeShaderRenderer().createDataTexture(rgba, width, height, owner)
  }

  /** `source` (a `<video>`, a picture) uploaded: into `texture`, or a new one named for `owner`. */
  upload(owner: string, texture: THREE.Texture | null, source: HTMLVideoElement | HTMLImageElement): THREE.Texture {
    const renderer = getThreeShaderRenderer()
    if (!texture) return renderer.createTexture(source, owner)
    renderer.updateTexture(texture, source as HTMLVideoElement)
    return texture
  }

  disposeTexture(texture: unknown): void {
    if (texture instanceof THREE.Texture) texture.dispose()
  }

  // 2D canvases.

  /** The canvas itself, for what takes one (a video frame). */
  canvasElement(canvas: number): Canvas2D | null {
    return this.canvases.get(canvas)?.canvas ?? null
  }

  /** `element` in a canvas's place, for one something else draws on (Live2D, in WebGL). */
  canvasReplace(canvas: number, element: HTMLCanvasElement): void {
    const s = this.canvases.get(canvas)
    if (!s) return
    s.canvas.width = s.canvas.height = 0
    s.canvas = element
  }

  private surface(canvas: Canvas2D, owner: string): number {
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
    this.canvases.set(++this.made, { canvas, ctx, owner, texture: null, scratch: null })
    return this.made
  }

  canvasNew(owner: string): number {
    return this.surface(document.createElement('canvas'), owner)
  }

  canvasNewSized(owner: string, width: number, height: number): number {
    return this.surface(new OffscreenCanvas(width, height), owner)
  }

  /** The canvas a module keeps for the session under `key`, sized once if a size is given. */
  canvasNamed(key: string, width?: number, height?: number): number {
    let id = this.named.get(key)
    if (id === undefined) {
      const canvas = document.createElement('canvas')
      if (width !== undefined) canvas.width = width
      if (height !== undefined) canvas.height = height
      this.named.set(key, (id = this.surface(canvas, key)))
    }
    return id
  }

  canvasDraw(canvas: number, calls: CanvasCall[]): void {
    const s = this.canvases.get(canvas)
    if (!s) return
    const ctx = s.ctx as unknown as Record<string, unknown>
    for (const [name, ...args] of calls) {
      if (name === 'width') s.canvas.width = args[0] as number
      else if (name === 'height') s.canvas.height = args[0] as number
      else if (name === 'set') ctx[args[0] as string] = args[1]
      else if (name === 'drawImage') this.draw(s, args)
      else if (name === 'putImageData') this.put(s, args)
      // Made when the node asked for the width (`canvasMeasure`).
      else if (name !== 'measureText') (ctx[name] as (...a: unknown[]) => void)(...args)
    }
  }

  /** `drawImage` of a video, a canvas or a texture (read back when it's a render's). */
  private draw(s: Surface, [source, ...at]: unknown[]): void {
    const picture = source instanceof THREE.Texture ? drawableOf(source, s) : source
    if (picture) (s.ctx.drawImage as (...a: unknown[]) => void)(picture, ...at)
    this.drawn(source)
  }

  /** `putImageData` of pixels a node made (`{ width, height, rgba }`), or of a texture's. */
  private put(s: Surface, [source, x, y]: unknown[]): void {
    const made = source as { width: number; height: number; rgba?: Uint8Array }
    const image = made.rgba ? new ImageData(new Uint8ClampedArray(made.rgba), made.width, made.height) : convertToImageData(source)
    if (image) s.ctx.putImageData(image, x as number, y as number)
  }

  canvasMeasure(canvas: number, text: string): number {
    return this.canvases.get(canvas)?.ctx.measureText(text).width ?? 0
  }

  canvasPublish(canvas: number): THREE.Texture | null {
    const s = this.canvases.get(canvas)
    if (!s) return null
    const renderer = getThreeShaderRenderer()
    if (s.texture) renderer.updateTexture(s.texture, s.canvas as HTMLCanvasElement)
    else s.texture = renderer.createTexture(s.canvas as HTMLCanvasElement, s.owner)
    return s.texture
  }

  canvasRepublish(canvas: number): THREE.Texture | null {
    const s = this.canvases.get(canvas)
    if (!s) return null
    s.texture?.dispose()
    s.texture = null
    return this.canvasPublish(canvas)
  }

  canvasFree(canvas: number): void {
    const s = this.canvases.get(canvas)
    if (!s) return
    this.canvases.delete(canvas)
    s.texture?.dispose()
    s.canvas.width = 0
    s.canvas.height = 0
    if (s.scratch) s.scratch.width = s.scratch.height = 0
  }

  canvasRead(canvas: number, x: number, y: number, width: number, height: number): ImageData | null {
    return this.canvases.get(canvas)?.ctx.getImageData(x, y, width, height) ?? null
  }

  canvasUrl(canvas: number, type: string, quality?: number): string | null {
    const c = this.canvases.get(canvas)?.canvas
    return c && 'toDataURL' in c ? c.toDataURL(type, quality) : null
  }

  stop(): void {
    this.scratch = null
  }
}
