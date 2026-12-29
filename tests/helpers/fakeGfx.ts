/**
 * A scripted renderer, standing in for `ThreeShaderRenderer` while nodes are recorded (the stories
 * in tests/unit/vectors/net.test.ts and the grid). It keeps what the real one keeps that a node can
 * see: a render target per render id and size (a new size frees the old one, so A → B → A is a third
 * texture), the frame time, and `iFrame`, which counts every render in the process. It logs each
 * compile and render with what the real one would have done (the built-in uniforms it sets, the
 * output size it picks) and what it answered, so the native replay can check a node's logic exactly
 * with no GPU (docs/agents/plans/N4_GRAPHICS_2026-12.md §2).
 *
 * A texture is a `THREE.Texture` with its size on `image`, named for the native side: a render's
 * output `texture#<render id>/<n>` (the n-th target made for that id), a story's own (`{ texture:
 * [name, w, h] }`, an upstream node's output) `texture#<name>`.
 *
 * A compiled shader's material answers `{}` for its uniforms: its output size never comes from
 * `u_texture` (a render with no size given is 512²), as the browser's never does for one either,
 * since no definition a node compiles with is named `u_texture` (`parseUniformsFromCode` skips the
 * built-in names, and no preset declares one: tests/unit/docs/nativeDefs.test.ts checks).
 *
 * Effect shaders (`compileEffectShader`: Blur, Blend…) are materials every node shares under a key,
 * kept for the session; nodes write their uniforms onto them. A render of one logs the material's
 * uniforms as WebGL takes them (by the type declared: a float through `Number`, an int through
 * ToInt32, a vector's components, a sampler's texture or `null` for the blank one), which is all
 * the picture can depend on, and which a function value can't break.
 *
 * Pixel reads (`createAsyncReader`, what Pixel At and Analyze Image read back with) go through
 * `getWebGLRenderer()`'s `reader`, which the recorders put in place of `services/visual/readback`.
 * A read lands at the next poll (a story can make one late, `gfxReadLate`) and holds noise from the
 * texture's name and how many reads the reader has started, unless a story says what it holds
 * (`gfxPixels`). The noise is xorshift32 seeded with `sourceHash`, which the native replay computes
 * the same way for the flows, where nothing is scripted.
 *
 * A 2D canvas (an overlay node's, tests/helpers/fakeCanvas.ts) becomes a texture named for its
 * owner, `texture#<owner>/canvas<n>` (n counting the owner's canvases), and each upload logs what
 * was done to the canvas since the last (`gfxCanvas`). A texture read back into a canvas
 * (`renderToCanvas`) is a tag on the canvas, which drawing it passes on. A drawn canvas read back
 * (`canvasRead`, the reader the recorders give fakeCanvas) logs what was done to it since it was
 * last taken (`gfxCanvasRead`) and holds noise seeded by the read's number in the case.
 *
 * A camera's `<video>` (tests/helpers/fakeCamera.ts) becomes a texture named for its owner,
 * `texture#<owner>/video<n>`, and each upload logs the video and its size (`gfxVideo`).
 *
 * A loaded picture (tests/helpers/fakeImage.ts) becomes a texture named for its owner,
 * `texture#<owner>/image<n>`, holding the `<img>` itself as three's does, logged with its size and
 * the picture (`gfxImage`); its `dispose()` is logged (`gfxDispose`).
 *
 * A texture of pixels made on the CPU (`createDataTexture`, LUT FX's table) is named for its owner,
 * `texture#<owner>/data<n>`, and logged with its size and its pixels' hash (`gfxDataTexture`);
 * its `dispose()` is logged too (`gfxDispose`).
 *
 * Textures carry what three's carry that a node reads: `isRenderTargetTexture` on a render's
 * output and a story's (an upstream node's output, as a shader's would be), and `version`, which
 * three bumps at each upload of a canvas (`createTexture` makes it 1, `updateTexture` adds one).
 * The browser's renderer also bumps a canvas texture's version at each render that samples it;
 * the fake doesn't, so a node comparing versions (the Thermal Printer) sees a change only at
 * uploads. Overlays upload every frame they run, so the two differ only in a frame where an
 * overlay doesn't run but a shader still samples its texture.
 */
import * as THREE from 'three'
import type { NetCall, NetEvent } from './vectorFormat'
import { type CanvasOp, copyOf, drawTexture, holdTexture, isFakeCanvas, markUploaded, resetFakeCanvas, takeOps, textureImages } from './fakeCanvas'
import { fakeVideoSize, isFakeVideo } from './fakeCamera'
import { fakeImageSize, isFakeImage } from './fakeImage'
import { beginPointerFrame, getPointer, shadertoyMouse } from '@/services/input/pointer'
import { bytesHash, readNoise, sourceHash } from './hashes'

export { bytesHash, readNoise, sourceHash } from './hashes'

const HANDLE = Symbol.for('latch.handle')
const DEFAULT_SIZE = 512

type Uniform = { name: string; type: string; value: unknown }
type Material = {
  material: { dispose(): void; needsUpdate?: boolean }
  uniforms: Record<string, { value: unknown }>
  /** An effect material's declared uniforms, `[name, type]` in the order the source declares them. */
  declared?: [string, string][]
}

/**
 * A `THREE.Texture` (to `instanceof`) with its size on `image`. Not constructed: three's constructor
 * draws `Math.random` for a uuid, which the recorder would log as the node's own draws.
 */
function named(name: string, width: number, height: number, renderTarget = true): THREE.Texture {
  const t = Object.create(THREE.Texture.prototype) as THREE.Texture
  const image = { width, height }
  textureImages.set(image, null)
  Object.defineProperty(t, 'image', { value: image, writable: true })
  Object.defineProperty(t, 'version', { value: 0, writable: true })
  if (renderTarget) Object.defineProperty(t, 'isRenderTargetTexture', { value: true })
  ;(t as unknown as Record<symbol, string>)[HANDLE] = `texture#${name}`
  return t
}

/** A pixel reader as `services/visual/readback` makes one. */
export interface FakeReader {
  read(target: unknown): void
  poll(): Uint8Array | null
  dispose(): void
}

type Pixels = Extract<NetEvent, { gfxPixels: unknown }>['gfxPixels']

/** `compileEffectShader`'s uniforms: every `uniform <type> <name>;` the source declares. */
const EFFECT_UNIFORM = /uniform\s+(\w+)\s+(\w+)\s*;/g

export class FakeGfx {
  private time = 0
  private frame = 0
  private clicked = false
  private lost = false
  private compileFail: string | null = null
  /** Pixel readers made, and what the next read started is like (scripted). */
  private readers = 0
  /** Drawn canvases read back (`canvasRead`) in this case. */
  private canvasReads = 0
  private readLate = 0
  private readPixels: Pixels | null = null
  /** Render targets by `${id}_${w}_${h}`, each render id's current key, and how many each id made. */
  private targets = new Map<string, THREE.Texture>()
  private keyOf = new Map<string, string>()
  private made = new Map<string, number>()
  private stories = new Map<string, THREE.Texture>()
  /** How many canvases each owner has made textures of. */
  private canvases = new Map<string, number>()
  /** How many textures of pixels each owner has made. */
  private datas = new Map<string, number>()
  private videos = new Map<string, number>()
  private images = new Map<string, number>()
  /** Effect materials by key (`_blur`…), and the blank texture an unset sampler holds (1×1). */
  private effects = new Map<string, Material>()
  private readonly blank = (() => {
    const t = Object.create(THREE.Texture.prototype) as THREE.Texture
    Object.defineProperty(t, 'image', { value: { width: 1, height: 1 } })
    return t
  })()

  constructor(private readonly log: (call: NetCall) => void) {
    resetFakeCanvas()
  }

  reset(): void {
    resetFakeCanvas()
    this.time = 0
    this.frame = 0
    this.clicked = false
    this.lost = false
    this.compileFail = null
    this.readers = 0
    this.canvasReads = 0
    this.readLate = 0
    this.readPixels = null
    this.targets.clear()
    this.keyOf.clear()
    this.made.clear()
    this.stories.clear()
    this.canvases.clear()
    this.datas.clear()
    this.videos.clear()
    this.images.clear()
    this.effects.clear()
  }

  /**
   * A script canvas's texture flagged for upload (fakeCanvas's `upload`): named for the canvas,
   * `texture#offscreen<k>/canvas1`, and logged as an overlay's upload is.
   */
  uploadScriptCanvas(canvas: object, texture: THREE.Texture): void {
    const c = canvas as { width: number; height: number; [k: symbol]: string }
    const t = texture as unknown as { [k: symbol]: string }
    t[HANDLE] ??= `texture#${c[HANDLE].replace('#', '')}/canvas1`
    this.log(['gfxCanvas', texture, { w: c.width, h: c.height, ops: takeOps(canvas as HTMLCanvasElement) }])
  }

  /** A script canvas drawn into another (fakeCanvas's `drawn`): what was done to it, if anything. */
  drawnScriptCanvas(canvas: object): void {
    const ops = takeOps(canvas as HTMLCanvasElement)
    const c = canvas as { width: number; height: number }
    if (ops.length) this.log(['gfxCanvasDrawn', canvas, { w: c.width, h: c.height, ops }])
  }

  /**
   * An upload of an overlay's canvas: what was done to it since the last, and its size now. Three
   * bumps the texture's version (`needsUpdate`).
   */
  private uploadCanvas(texture: THREE.Texture, canvas: HTMLCanvasElement): void {
    const { width, height } = canvas
    // The app's holds the canvas itself: drawn, it's the canvas as last uploaded.
    const image = { width, height }
    textureImages.set(image, texture)
    ;(texture as { image: unknown }).image = image
    texture.version++
    this.log(['gfxCanvas', texture, { w: width, h: height, ops: takeOps(canvas) }])
  }

  /**
   * A camera frame uploaded: the `<video>` it came from and its size now (three takes the
   * element's `videoWidth` × `videoHeight`). The texture holds the `<video>`, as the app's does
   * (`createTexture`/`updateTexture` set `texture.image = video`), so a node asking whether it's
   * video-backed is answered as in the app. Three bumps the version, as for a canvas.
   */
  private uploadVideo(texture: THREE.Texture, video: HTMLVideoElement): void {
    const [w, h] = fakeVideoSize(video)
    ;(texture as { image: unknown }).image = video
    texture.version++
    const handle = (video as unknown as Record<symbol, string>)[HANDLE]
    this.log(['gfxVideo', texture, { w, h, video: handle }])
  }

  /**
   * A drawn canvas read back (fakeCanvas's reader): what was done to it since it was last taken
   * and the rectangle (or the message a refused read threw), logged; noise seeded by the read's
   * number in the case.
   */
  canvasRead(ops: CanvasOp[], rect: [number, number, number, number] | string): { n: number; data: Uint8ClampedArray } {
    const n = ++this.canvasReads
    this.log(['gfxCanvasRead', n, ops, rect])
    const size = typeof rect === 'string' ? 0 : rect[2] * rect[3] * 4
    return { n, data: new Uint8ClampedArray(readNoise(`canvas#${n}`, size).buffer) }
  }

  /** A uniform's value as WebGL takes it, by its declared type. */
  private glValue(type: string, v: unknown): unknown {
    if (type === 'sampler2D') return v instanceof THREE.Texture && v !== this.blank ? v : null
    if (type === 'float') return Number(v)
    if (type === 'int') return Number(v) | 0
    const vec = v as Record<string, unknown>
    return ['x', 'y', 'z', 'w'].slice(0, Number(type.slice(3))).map((c) => Number(vec[c]))
  }

  /** A script event for the renderer. `texture` events are facts the replay needs (kept `before`). */
  script(e: NetEvent): boolean {
    if ('texture' in e) {
      const [name, w, h, kind] = e.texture
      // An image's (a Webcam Snapshot's, an Image Loader's): no render's, uploaded once (version 1).
      // A camera's holds its <video>, whose width and height attributes are 0: the picture's size
      // is videoWidth × videoHeight.
      const t = named(name, w, h, kind === undefined)
      if (kind !== undefined) t.version = 1
      if (kind === 'video') t.image = { width: 0, height: 0, videoWidth: w, videoHeight: h }
      this.stories.set(name, t)
    } else if ('textureUpload' in e) this.texture(e.textureUpload).version++
    else if ('gfxCompileFail' in e) this.compileFail = e.gfxCompileFail
    else if ('gfxLost' in e) this.lost = e.gfxLost
    else if ('gfxReadLate' in e) this.readLate = e.gfxReadLate
    else if ('gfxPixels' in e) this.readPixels = e.gfxPixels
    else return false
    return true
  }

  /**
   * `createAsyncReader(webgl, w, h)`: one read in flight at a time, landing at the next poll (or as
   * many later as a story said), holding noise or what a story scripted.
   */
  reader(w: number, h: number): FakeReader {
    const id = ++this.readers
    this.log(['gfxReader', id, w, h])
    let started = 0
    let flight: { bytes: Uint8Array; late: number } | null = null
    return {
      read: (target: unknown) => {
        this.log(['gfxRead', id, target])
        if (flight) return
        started++
        const name = String((target as Record<symbol, string>)[HANDLE]).replace(/^texture#/, '')
        flight = { bytes: this.pixels(w, h, `${name}#${started}`), late: this.readLate }
        this.readLate = 0
      },
      poll: () => {
        let bytes: Uint8Array | null = null
        if (flight && flight.late > 0) flight.late--
        else if (flight) {
          bytes = flight.bytes
          flight = null
        }
        this.log(['gfxPoll', id, bytes])
        return bytes
      },
      dispose: () => {
        flight = null
        this.log(['gfxReaderFree', id])
      },
    }
  }

  /** What a read of w × h holds: a story's pixels (once), else noise from `seed`. */
  private pixels(w: number, h: number, seed: string): Uint8Array {
    const p = this.readPixels
    this.readPixels = null
    if (!p) return readNoise(seed, w * h * 4)
    const out = new Uint8Array(w * h * 4)
    for (let i = 0; i < w * h; i++) out.set(p.fill, i * 4)
    for (const [x, y, ...rgba] of p.spots ?? []) out.set(rgba, (y * w + x) * 4)
    return out
  }

  /** A story's texture, for `{ $texture: name }` inputs. */
  texture(name: string): THREE.Texture {
    const t = this.stories.get(name)
    if (!t) throw new Error(`no story texture '${name}' (script { texture: [name, w, h] } first)`)
    return t
  }

  /** What `getThreeShaderRenderer()` returns while installed: the calls `runImageFx` and the visual GC make. */
  readonly renderer = {
    setTime: (time: number): void => {
      this.time = time
      this.clicked = beginPointerFrame(time)
    },
    compileShader: (
      code: string,
      vertex?: string,
      shadertoy?: boolean,
      defs?: Array<{ name: string; type: string; default?: unknown; count?: unknown }>,
    ): Material | { error: string } => {
      const error = this.compileFail
      this.compileFail = null
      this.log(['gfxCompile', sourceHash(code), error, {
        vertex: vertex ? sourceHash(vertex) : null,
        shadertoy: Boolean(shadertoy),
        defs: (defs ?? []).map((d) => [d.name, d.type, d.default, d.count]),
      }])
      if (error !== null) return { error }
      return { material: { dispose: () => {} }, uniforms: {} }
    },
    /**
     * `compileEffectShader(code, key)`: the shared material, made once per key. It never fails: the
     * browser's only builds the material (three compiles it at the first draw), so a scripted
     * compile failure is left for the next `compileShader`.
     */
    compileEffectShader: (code: string, key: string): Material | { error: string } => {
      const cached = this.effects.get(key)
      if (cached) return cached
      this.log(['gfxEffect', key, sourceHash(code), null])
      const uniforms: Record<string, { value: unknown }> = {}
      const declared: [string, string][] = []
      for (const [, type, name] of code.matchAll(EFFECT_UNIFORM)) {
        const value =
          type === 'sampler2D' ? this.blank
          : type === 'float' || type === 'int' ? 0
          : type === 'vec2' ? new THREE.Vector2()
          : type === 'vec3' ? new THREE.Vector3()
          : type === 'vec4' ? new THREE.Vector4()
          : undefined
        if (value === undefined) continue
        if (!(name in uniforms)) declared.push([name, type])
        else declared.splice(declared.findIndex(([n]) => n === name), 1, [name, type])
        uniforms[name] = { value }
      }
      const material = { material: { dispose: () => {} }, uniforms, declared }
      this.effects.set(key, material)
      return material
    },
    getEffectShader: (key: string): Material | null => this.effects.get(key) ?? null,
    /** `getRenderTarget(id, w, h)`: the target a render made under that id and size, if any. */
    getRenderTarget: (id: string, width?: number, height?: number): THREE.Texture | null =>
      this.targets.get(`${id}_${width ?? DEFAULT_SIZE}_${height ?? DEFAULT_SIZE}`) ?? null,
    /** Stands in for the three renderer: only what `createAsyncReader` (mocked) takes from it. */
    getWebGLRenderer: (): { reader: (w: number, h: number) => FakeReader } => ({ reader: (w, h) => this.reader(w, h) }),
    render: (shader: Material, user: Uniform[], id: string, width?: number, height?: number): THREE.Texture | null => {
      // A size not given is `u_texture`'s (the material's, as it stands before this render's own
      // uniforms), when it has one with both sides; else 512.
      let w = width ?? DEFAULT_SIZE
      let h = height ?? DEFAULT_SIZE
      if (width === undefined || height === undefined) {
        const img = (shader.uniforms.u_texture?.value as THREE.Texture | undefined)?.image as { width?: number; height?: number; videoWidth?: number; videoHeight?: number } | undefined
        const sw = img?.videoWidth || img?.width
        const sh = img?.videoHeight || img?.height
        if (sw && sh) {
          w = width ?? sw
          h = height ?? sh
        }
      }
      const uniforms = user.map((u) => [u.name, u.type, u.type === 'sampler2D' ? (u.value instanceof THREE.Texture ? u.value : null) : u.value])
      // An effect material: the built-ins it declares are set as on any material, and its uniforms
      // are logged as they stand.
      const effect = shader.declared
      const material = () => Object.fromEntries(effect!.map(([n, t]) => [n, this.glValue(t, shader.uniforms[n].value)]))
      if (this.lost) {
        // A lost context renders nothing and sets nothing; what the node asked for is still logged.
        this.log(['gfxRender', id, effect ? { w, h, material: material() } : { w, h, uniforms }, null])
        return null
      }
      const key = `${id}_${w}_${h}`
      let target = this.targets.get(key)
      if (!target) {
        const prev = this.keyOf.get(id)
        if (prev && prev !== key) this.targets.delete(prev)
        const n = (this.made.get(id) ?? 0) + 1
        this.made.set(id, n)
        target = named(`${id}/${n}`, w, h)
        this.targets.set(key, target)
        this.keyOf.set(id, key)
      }
      const mouse = shadertoyMouse(getPointer(), this.clicked, w, h)
      if (effect) {
        const set = (n: string, v: unknown) => {
          if (shader.uniforms[n]) shader.uniforms[n].value = v
        }
        for (const n of ['iTime', 'u_time']) set(n, this.time)
        for (const n of ['iFrame', 'u_frame']) set(n, this.frame)
        for (const n of ['iResolution', 'u_resolution']) (shader.uniforms[n]?.value as THREE.Vector2 | undefined)?.set(w, h)
        for (const n of ['iMouse', 'u_mouse']) (shader.uniforms[n]?.value as THREE.Vector4 | undefined)?.set(...mouse)
        for (const n of ['iChannel0', 'iChannel1', 'iChannel2', 'iChannel3']) set(n, this.blank)
        this.log(['gfxRender', id, { w, h, material: material() }, target])
      } else {
        this.log(['gfxRender', id, { w, h, time: this.time, frame: this.frame, mouse, uniforms }, target])
      }
      this.frame++
      return target
    },
    /**
     * An overlay's canvas, a camera's `<video>` (tests/helpers/fakeCamera.ts) or a loaded picture
     * (tests/helpers/fakeImage.ts), named by its owner.
     */
    createTexture: (source: unknown, name?: string): THREE.Texture => {
      if (isFakeImage(source) && name) {
        const n = (this.images.get(name) ?? 0) + 1
        this.images.set(name, n)
        const [w, h] = fakeImageSize(source)
        const texture = named(`${name}/image${n}`, w, h, false)
        // three's texture holds the element: a node reading `texture.image` has the `<img>`.
        ;(texture as { image: unknown }).image = source
        texture.version = 1 // needsUpdate
        Object.defineProperty(texture, 'dispose', { value: () => this.log(['gfxDispose', texture]) })
        const image = (source as unknown as Record<symbol, string>)[HANDLE]
        this.log(['gfxImage', texture, { w, h, image }])
        return texture
      }
      // A camera's (the owner's name given) or a file's (Video Player's: none, the renderer's '').
      if (isFakeVideo(source)) {
        name ??= ''
        const n = (this.videos.get(name) ?? 0) + 1
        this.videos.set(name, n)
        const [w, h] = fakeVideoSize(source)
        const texture = named(`${name}/video${n}`, w, h, false)
        this.uploadVideo(texture, source)
        return texture
      }
      // A canvas holding a 3D draw (Render 3D's copy, which Main Output takes): its texture is
      // the canvas's, whichever draw it holds when read, as natively the draw itself is passed on.
      if (isFakeCanvas(source) && typeof copyOf(source) === 'object' && copyOf(source) !== null) {
        const t = named('', source.width, source.height, false)
        Object.defineProperty(t, HANDLE, { get: () => (copyOf(source) as Record<symbol, string> | null)?.[HANDLE] })
        return t
      }
      if (!isFakeCanvas(source)) throw new Error('fakeGfx: only an overlay canvas, a camera or a picture becomes a texture here')
      // An unnamed one (Depth Estimation's) is the renderer's default name, ''.
      name ??= ''
      const n = (this.canvases.get(name) ?? 0) + 1
      this.canvases.set(name, n)
      const texture = named(`${name}/canvas${n}`, source.width, source.height, false)
      this.uploadCanvas(texture, source)
      markUploaded(source, texture)
      return texture
    },
    updateTexture: (texture: THREE.Texture, source: unknown): void => {
      if (isFakeVideo(source)) return this.uploadVideo(texture, source)
      if (!isFakeCanvas(source)) throw new Error('fakeGfx: only an overlay canvas or a camera updates a texture here')
      if (copyOf(source) !== null) {
        // a 3D draw's canvas: its texture follows it (createTexture), at the size it is now
        Object.assign(texture.image as object, { width: source.width, height: source.height })
        return
      }
      this.uploadCanvas(texture, source)
    },
    /**
     * A texture read back into a canvas (`threeTextureToImageData`), which then holds its picture,
     * scaled to the canvas as the renderer scales it (the overlays' scratch canvas is the
     * texture's size, or 512 a side the texture doesn't have). With the context lost the browser
     * reads nothing back, leaving the canvas blank; it still holds the texture here, since drawing
     * a blank canvas and drawing a texture that can't be read both leave the picture as it was
     * (the native raster's rule).
     */
    renderToCanvas: (texture: THREE.Texture, canvas: HTMLCanvasElement): void => {
      // Anything else truthy (a number, a plain `{ image }`) reaches three's material as its map,
      // which reads `map.matrix.elements` and throws (measured in Chrome, three r187); a camera's
      // texture is drawn straight from its <video>. A lost context returns before either.
      const video = texture && isFakeVideo((texture as { image?: unknown }).image)
      if (texture && !this.lost && !video && !(texture instanceof THREE.Texture)) {
        throw new TypeError("Cannot read properties of undefined (reading 'elements')")
      }
      if (isFakeCanvas(canvas)) holdTexture(canvas, texture)
    },
    /**
     * `blitToCanvas(texture, canvas)` (Record Video's copy of what it records): the canvas sized
     * to the texture where it isn't already, cleared, and the texture drawn over it, which is
     * what a native node draws. A lost context, or a texture with a side of 0, draws nothing.
     */
    blitToCanvas: (texture: THREE.Texture, target: HTMLCanvasElement): boolean => {
      if (this.lost || !texture) return false
      const ctx = target.getContext('2d')
      if (!ctx) return false
      const img = (texture as { image?: unknown }).image
      if (isFakeVideo(img)) throw new Error("fakeGfx: a camera's texture blitted to a canvas isn't recorded")
      const [w, h] = isFakeImage(img) ? fakeImageSize(img) : [(img as { width?: number } | null)?.width ?? 0, (img as { height?: number } | null)?.height ?? 0]
      if (!w || !h) return false
      if (target.width !== w) target.width = w
      if (target.height !== h) target.height = h
      ctx.clearRect(0, 0, w, h)
      drawTexture(target, texture)
      return true
    },
    /** `drawable(texture, canvas)` (an overlay's picture): the canvas at its size, holding the texture as a readback does. */
    drawable: (texture: THREE.Texture, canvas: HTMLCanvasElement): HTMLCanvasElement => {
      const { width, height } = texture.image as { width: number; height: number }
      canvas.width = width
      canvas.height = height
      if (isFakeCanvas(canvas)) holdTexture(canvas, texture)
      return canvas
    },
    /** A texture of pixels made on the CPU, named by its owner; its `dispose()` logged. */
    createDataTexture: (pixels: Uint8Array, width: number, height: number, name?: string): THREE.Texture => {
      if (!name) throw new Error('fakeGfx: a texture of pixels is named by its owner here')
      const n = (this.datas.get(name) ?? 0) + 1
      this.datas.set(name, n)
      const texture = named(`${name}/data${n}`, width, height, false)
      texture.version = 1 // needsUpdate
      Object.defineProperty(texture, 'dispose', { value: () => this.log(['gfxDispose', texture]) })
      this.log(['gfxDataTexture', texture, { w: width, h: height, pixels: bytesHash(pixels) }])
      return texture
    },
    createTextureFromWebGL: (): null => null,
    /** `disposeVisualNode`: every target whose key starts `${id}_` (its passes' too). */
    disposeNode: (id: string): void => {
      this.log(['gfxFree', id])
      for (const key of [...this.targets.keys()]) if (key.startsWith(`${id}_`)) this.targets.delete(key)
      for (const [rid, key] of [...this.keyOf]) if (!this.targets.has(key)) this.keyOf.delete(rid)
    },
    /** `deleteRenderTarget(id)`: every target whose key starts `${id}_`, at any size. */
    deleteRenderTarget: (id: string): void => {
      this.log(['gfxDelete', id])
      for (const key of [...this.targets.keys()]) if (key.startsWith(`${id}_`)) this.targets.delete(key)
      for (const [rid, key] of [...this.keyOf]) if (!this.targets.has(key)) this.keyOf.delete(rid)
    },
    gcRenderTargets: (isOwned: (renderId: string) => boolean): number => {
      let freed = 0
      for (const [rid, key] of [...this.keyOf]) {
        if (isOwned(rid)) continue
        this.log(['gfxFree', rid])
        this.targets.delete(key)
        this.keyOf.delete(rid)
        freed++
      }
      return freed
    },
  }
}
