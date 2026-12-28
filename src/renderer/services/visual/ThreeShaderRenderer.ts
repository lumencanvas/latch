/**
 * Three.js-based 2D Shader Renderer
 *
 * Uses Three.js for 2D shader rendering with proper per-node render targets.
 * This solves the critical bugs in the original ShaderRenderer:
 * 1. Proper per-node framebuffer management via WebGLRenderTarget
 * 2. Correct texture-to-canvas display via renderToCanvas()
 * 3. Clean uniform management via ShaderMaterial
 */

import * as THREE from 'three'
import { beginPointerFrame, getPointer, shadertoyMouse } from '@/services/input/pointer'

/** Pixel dimensions of a texture source, covering canvas/image (width/height) and video (videoWidth/Height). */
function sourceDimensions(
  source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement
): [number, number] {
  const v = source as HTMLVideoElement
  const w = (source as HTMLCanvasElement).width || v.videoWidth || 0
  const h = (source as HTMLCanvasElement).height || v.videoHeight || 0
  return [w, h]
}

export interface CompiledShaderMaterial {
  material: THREE.ShaderMaterial
  uniforms: THREE.ShaderMaterialParameters['uniforms']
}

export interface ThreeShaderUniform {
  name: string
  /** `vec3[]` takes a flat number array (`count * 3`), which three uploads as-is. */
  type: 'float' | 'int' | 'bool' | 'vec2' | 'vec3' | 'vec4' | 'vec3[]' | 'sampler2D' | 'samplerCube'
  value: number | number[] | boolean | THREE.Texture | null
}

/** A uniform the compiler declares and defaults; `count` makes it an array (`vec3 name[count]`). */
type UniformDef = { name: string; type: string; default?: unknown; count?: number }

// Default vertex shader for fullscreen quad
const DEFAULT_VERTEX_SHADER = `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

/** The code after this is counted from line 1, so an error names a line its author can see. */
const FROM_LINE_ONE = '\n#line 1\n'

// Shadertoy compatibility wrapper - prepended to user's fragment shader
const SHADERTOY_WRAPPER_PREFIX = `
varying vec2 vUv;

uniform float iTime;
uniform vec2 iResolution;
uniform vec4 iMouse;
uniform int iFrame;
uniform sampler2D iChannel0;
uniform sampler2D iChannel1;
uniform sampler2D iChannel2;
uniform sampler2D iChannel3;

`

const SHADERTOY_WRAPPER_SUFFIX = `
void main() {
  vec4 fragColor;
  mainImage(fragColor, vUv * iResolution);
  gl_FragColor = fragColor;
}
`

// Raw GLSL fragment shader prefix (non-Shadertoy mode)
const RAW_FRAGMENT_PREFIX = `
varying vec2 vUv;

uniform float u_time;
uniform vec2 u_resolution;
uniform vec4 u_mouse;
uniform int u_frame;
uniform sampler2D iChannel0;
uniform sampler2D iChannel1;
uniform sampler2D iChannel2;
uniform sampler2D iChannel3;

// Shadertoy compatibility aliases
#define iTime u_time
#define iResolution u_resolution
#define iMouse u_mouse
#define iFrame u_frame
`

// Effect shader prefix - minimal wrapper for post-processing effects
const EFFECT_VERTEX_SHADER = `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

/** Max GPU-readback rate for on-screen (DOM-attached) preview canvases in renderToCanvas. */
const PREVIEW_READBACK_FPS = 30

const EFFECT_FRAGMENT_PREFIX = `
varying vec2 vUv;
`

/**
 * Whether a fragment shader brings its own `main()`. A `mainImage` shader doesn't: matched as the
 * text "void main", it got the raw prefix and no main(), and failed to compile with Shadertoy off.
 */
export function hasOwnMain(source: string): boolean {
  return /\bvoid\s+main\s*\(/.test(source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))
}

export class ThreeShaderRenderer {
  private renderer: THREE.WebGLRenderer
  private canvas: HTMLCanvasElement
  private scene: THREE.Scene
  private camera: THREE.OrthographicCamera
  private quad: THREE.Mesh
  private renderTargets: Map<string, THREE.WebGLRenderTarget> = new Map()
  /** nodeId → its current render-target key (`${nodeId}_${w}_${h}`), to free the old size on resize. */
  private renderTargetKeyByNode: Map<string, string> = new Map()
  /** Reused readback buffers for renderToCanvas (was 2 full-frame allocs + a temp canvas per call). */
  private readbackPixels: Uint8Array = new Uint8Array(0)
  private readbackFlipped: Uint8ClampedArray<ArrayBuffer> = new Uint8ClampedArray(0)
  private readbackCanvas: HTMLCanvasElement | null = null
  /** Last GPU readback time per on-screen preview canvas (throttle, see renderToCanvas). */
  private previewReadbackAt: WeakMap<HTMLCanvasElement, number> = new WeakMap()
  private materials: Map<string, THREE.ShaderMaterial> = new Map()
  private effectShaders: Map<string, CompiledShaderMaterial> = new Map()
  private defaultSize = { width: 512, height: 512 }

  // Time and frame tracking
  private _time = 0
  private _frame = 0
  // A press on an output surface since the last frame (Shadertoy's positive iMouse.w).
  private _mouseClicked = false

  // Context loss handling
  private _contextLost = false
  private _boundContextLost: ((e: Event) => void) | null = null
  private _boundContextRestored: ((e: Event) => void) | null = null

  // Blank texture for unbound samplers
  private blankTexture: THREE.DataTexture

  // Cached display material for renderToCanvas
  private displayMaterial: THREE.MeshBasicMaterial | null = null
  private blitMaterial: THREE.ShaderMaterial | null = null

  // Track if we're using a renderer passed in by the caller
  private _usesSharedRenderer = false

  constructor(sharedRenderer?: THREE.WebGLRenderer) {
    if (sharedRenderer) {
      // Use the renderer passed in
      this.renderer = sharedRenderer
      this.canvas = sharedRenderer.domElement
      this._usesSharedRenderer = true
    } else {
      // Create a dedicated canvas for Three.js 2D shader rendering
      this.canvas = document.createElement('canvas')
      this.canvas.width = this.defaultSize.width
      this.canvas.height = this.defaultSize.height

      // Create WebGL renderer
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        alpha: true,
        antialias: false,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      })
      this.renderer.setSize(this.defaultSize.width, this.defaultSize.height)
      this.renderer.setPixelRatio(1)
      this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace
    }

    // Create orthographic camera for 2D rendering
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10)
    this.camera.position.z = 1

    // Create scene
    this.scene = new THREE.Scene()

    // Create fullscreen quad geometry
    const geometry = new THREE.PlaneGeometry(2, 2)
    const material = new THREE.MeshBasicMaterial({ color: 0x000000 })
    this.quad = new THREE.Mesh(geometry, material)
    this.scene.add(this.quad)

    // Create blank texture for unbound samplers
    const blankData = new Uint8Array([0, 0, 0, 255])
    this.blankTexture = new THREE.DataTexture(blankData, 1, 1, THREE.RGBAFormat)
    this.blankTexture.needsUpdate = true

    if (!sharedRenderer) {
      this.setupContextLossHandling()
    }
  }

  /**
   * Check if using a renderer passed in by the caller
   */
  usesSharedRenderer(): boolean {
    return this._usesSharedRenderer
  }

  /**
   * Setup WebGL context loss/restore handling
   */
  private setupContextLossHandling(): void {
    this._boundContextLost = (e: Event) => {
      e.preventDefault()
      this._contextLost = true
      console.warn('[ThreeShaderRenderer] WebGL context lost')
      // Clear caches - GPU resources are invalid
      this.renderTargets.clear()
      this.renderTargetKeyByNode.clear()
      this.materials.clear()
    }

    this._boundContextRestored = () => {
      console.log('[ThreeShaderRenderer] WebGL context restored')
      this._contextLost = false
      // Resources will be recreated on demand
    }

    this.canvas.addEventListener('webglcontextlost', this._boundContextLost)
    this.canvas.addEventListener('webglcontextrestored', this._boundContextRestored)
  }

  /**
   * Check if context is lost
   */
  isContextLost(): boolean {
    return this._contextLost
  }

  /**
   * Generate GLSL uniform declarations from uniform definitions
   * Skips uniforms that are already declared in the source code
   */
  private generateUniformDeclarations(
    uniformDefs: UniformDef[],
    existingSource?: string
  ): string {
    if (!uniformDefs || uniformDefs.length === 0) return ''

    const declarations: string[] = []
    for (const def of uniformDefs) {
      // Skip if this uniform is already declared in the source code
      if (existingSource) {
        // Check for existing declaration pattern: uniform <type> <name>;
        const alreadyDeclared = new RegExp(
          `uniform\\s+(?:lowp|mediump|highp)?\\s*\\w+\\s+${def.name}\\s*(?:\\[\\s*\\d+\\s*\\])?\\s*;`
        ).test(existingSource)
        if (alreadyDeclared) continue
      }

      // Map type to GLSL type
      let glslType = def.type
      if (def.type === 'int') glslType = 'int'
      else if (def.type === 'float') glslType = 'float'
      else if (def.type === 'vec2') glslType = 'vec2'
      else if (def.type === 'vec3') glslType = 'vec3'
      else if (def.type === 'vec4') glslType = 'vec4'
      else if (def.type === 'sampler2D') glslType = 'sampler2D'

      declarations.push(`uniform ${glslType} ${def.name}${def.count ? `[${def.count}]` : ''};`)
    }
    return declarations.length > 0 ? declarations.join('\n') + '\n' : ''
  }

  /**
   * Compile a shader into a Three.js ShaderMaterial
   */
  compileShader(
    fragmentSource: string,
    vertexSource?: string,
    isShadertoy: boolean = false,
    uniformDefs?: UniformDef[]
  ): CompiledShaderMaterial | { error: string } {
    try {
      let finalFragmentSource: string
      const finalVertexSource = vertexSource ? FROM_LINE_ONE + vertexSource : DEFAULT_VERTEX_SHADER

      // Generate uniform declarations from definitions (skipping any already in the source)
      const userUniformDeclarations = this.generateUniformDeclarations(uniformDefs || [], fragmentSource) + FROM_LINE_ONE

      if (isShadertoy) {
        // Wrap Shadertoy-style shaders with user uniform declarations
        finalFragmentSource = SHADERTOY_WRAPPER_PREFIX + userUniformDeclarations + fragmentSource + SHADERTOY_WRAPPER_SUFFIX
      } else {
        // Check if user provided their own main(), if not add raw prefix
        if (hasOwnMain(fragmentSource)) {
          finalFragmentSource = RAW_FRAGMENT_PREFIX + userUniformDeclarations + fragmentSource
        } else {
          // Assume it's Shadertoy-style even without explicit flag
          finalFragmentSource = SHADERTOY_WRAPPER_PREFIX + userUniformDeclarations + fragmentSource + SHADERTOY_WRAPPER_SUFFIX
        }
      }

      // Create uniforms object with built-in uniforms
      const uniforms: THREE.ShaderMaterialParameters['uniforms'] = {
        iTime: { value: 0 },
        iResolution: { value: new THREE.Vector2(this.defaultSize.width, this.defaultSize.height) },
        iMouse: { value: new THREE.Vector4(0, 0, 0, 0) },
        iFrame: { value: 0 },
        iChannel0: { value: this.blankTexture },
        iChannel1: { value: this.blankTexture },
        iChannel2: { value: this.blankTexture },
        iChannel3: { value: this.blankTexture },
        // Raw uniform aliases
        u_time: { value: 0 },
        u_resolution: { value: new THREE.Vector2(this.defaultSize.width, this.defaultSize.height) },
        u_mouse: { value: new THREE.Vector4(0, 0, 0, 0) },
        u_frame: { value: 0 },
      }

      // Add user-defined uniforms with default values
      if (uniformDefs) {
        for (const def of uniformDefs) {
          if (def.count) {
            // Arrays (color lists): three uploads a flat number array of count × components.
            const size = def.count * (def.type === 'vec2' ? 2 : def.type === 'vec4' ? 4 : def.type === 'vec3' ? 3 : 1)
            const flat = Array.isArray(def.default) ? (def.default as number[]) : []
            uniforms[def.name] = { value: Array.from({ length: size }, (_, i) => Number(flat[i]) || 0) }
          } else if (def.type === 'float' || def.type === 'int') {
            uniforms[def.name] = { value: def.default ?? 0 }
          } else if (def.type === 'bool') {
            uniforms[def.name] = { value: def.default === true }
          } else if (def.type === 'vec2') {
            const val = Array.isArray(def.default) ? def.default : [0, 0]
            uniforms[def.name] = { value: new THREE.Vector2(val[0], val[1]) }
          } else if (def.type === 'vec3') {
            const val = Array.isArray(def.default) ? def.default : [0, 0, 0]
            uniforms[def.name] = { value: new THREE.Vector3(val[0], val[1], val[2]) }
          } else if (def.type === 'vec4') {
            const val = Array.isArray(def.default) ? def.default : [0, 0, 0, 1]
            uniforms[def.name] = { value: new THREE.Vector4(val[0], val[1], val[2], val[3]) }
          } else if (def.type === 'sampler2D' || def.type === 'samplerCube') {
            // Note: samplerCube uses same blank texture for now (cubemaps not fully supported)
            uniforms[def.name] = { value: this.blankTexture }
          }
        }
      }

      // Create ShaderMaterial
      const material = new THREE.ShaderMaterial({
        vertexShader: finalVertexSource,
        fragmentShader: finalFragmentSource,
        uniforms,
        glslVersion: THREE.GLSL1, // Use GLSL 1.0 for Shadertoy compatibility
      })

      // Force compilation and check for errors
      // Three.js doesn't throw on shader errors - it logs them and renders blank
      // We need to explicitly check the WebGL context for compilation errors
      const originalMaterial = this.quad.material
      this.quad.material = material

      // Capture console errors during compilation (Three.js logs shader errors)
      // Use object to avoid TypeScript closure inference issues
      const errorCapture = { message: null as string | null }
      const originalConsoleError = console.error
      console.error = (...args: unknown[]) => {
        const message = args.map(a => String(a)).join(' ')
        // Only catch actual shader compilation errors - be specific to avoid false positives
        // Three.js shader errors look like: "THREE.WebGLProgram: Shader Error 0 - VALIDATE_STATUS false"
        // followed by "ERROR: 0:XX: ..." lines
        const isShaderError =
          (message.includes('THREE.WebGLProgram') && message.includes('Shader Error')) ||
          (message.includes('ERROR:') && /ERROR:\s*\d+:\d+:/.test(message))
        if (isShaderError) {
          if (!errorCapture.message) {
            errorCapture.message = message
          }
        }
        originalConsoleError.apply(console, args)
      }

      try {
        // Create a temporary render target for validation
        const tempTarget = new THREE.WebGLRenderTarget(1, 1)
        this.renderer.setRenderTarget(tempTarget)
        this.renderer.render(this.scene, this.camera)
        this.renderer.setRenderTarget(null)
        tempTarget.dispose()
      } catch (renderError) {
        console.error = originalConsoleError
        this.quad.material = originalMaterial
        material.dispose()
        return { error: renderError instanceof Error ? renderError.message : 'Shader compilation failed' }
      }

      // Restore console.error
      console.error = originalConsoleError

      // Check if shader compilation failed (Three.js logged an error)
      if (errorCapture.message) {
        this.quad.material = originalMaterial
        material.dispose()
        // Its first error, by the line in the code it was given
        const [, line, what] = errorCapture.message.match(/ERROR: \d+:(\d+):\s*(.*)$/m) ?? []
        if (!line) return { error: 'Shader compilation failed' }
        const inVertex = /^VERTEX$/m.test(errorCapture.message)
        return { error: `${inVertex ? 'Vertex shader, line' : 'Line'} ${line}: ${what}` }
      }

      this.quad.material = originalMaterial

      return { material, uniforms }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown compilation error'
      return { error: msg }
    }
  }

  /**
   * Render a shader to a per-node render target
   * Returns the Three.js Texture (not raw WebGLTexture)
   */
  render(
    shader: CompiledShaderMaterial,
    userUniforms: ThreeShaderUniform[] = [],
    nodeId: string,
    width?: number,
    height?: number
  ): THREE.Texture | null {
    if (this._contextLost) return null

    const uniforms = shader.uniforms
    if (!uniforms) return null

    // Default the output size to the input texture's resolution so effects preserve
    // the source aspect ratio instead of squishing it into the 512² default. Only
    // u_texture (an effect's input) drives this — generative shader nodes have no
    // u_texture and keep the default size. Render-target inputs carry their size on
    // `image`, so chained effects stay correct too.
    let outWidth = width ?? this.defaultSize.width
    let outHeight = height ?? this.defaultSize.height
    if (width === undefined || height === undefined) {
      const img = (uniforms.u_texture?.value as THREE.Texture | undefined)?.image as
        { width?: number; height?: number; videoWidth?: number; videoHeight?: number } | undefined
      const sw = img?.videoWidth || img?.width
      const sh = img?.videoHeight || img?.height
      if (sw && sh) {
        outWidth = width ?? sw
        outHeight = height ?? sh
      }
    }

    // Get or create render target for this node
    const target = this.getOrCreateRenderTarget(nodeId, outWidth, outHeight)

    // These built-in uniforms exist on shader-NODE materials but NOT on effect
    // shaders — compileEffectShader only creates the uniforms its source declares,
    // and effects (color-correction/blur/blend/displacement) declare just their own
    // (u_texture, u_brightness, …). Accessing `.value` on an absent uniform threw a
    // TypeError every frame, which the engine swallowed → effect nodes rendered
    // nothing. Guard each so render() works for both shader-node and effect shaders.
    if (uniforms.iTime) uniforms.iTime.value = this._time
    if (uniforms.iResolution) uniforms.iResolution.value.set(outWidth, outHeight)
    if (uniforms.iMouse || uniforms.u_mouse) {
      // Shadertoy's iMouse in this render's own pixels, from the shared output-surface pointer.
      const [mx, my, mz, mw] = shadertoyMouse(getPointer(), this._mouseClicked, outWidth, outHeight)
      uniforms.iMouse?.value.set(mx, my, mz, mw)
      uniforms.u_mouse?.value.set(mx, my, mz, mw)
    }
    if (uniforms.iFrame) uniforms.iFrame.value = this._frame

    // Update raw aliases
    if (uniforms.u_time) uniforms.u_time.value = this._time
    if (uniforms.u_resolution) uniforms.u_resolution.value.set(outWidth, outHeight)
    if (uniforms.u_frame) uniforms.u_frame.value = this._frame

    // Reset channels to blank texture
    if (uniforms.iChannel0) uniforms.iChannel0.value = this.blankTexture
    if (uniforms.iChannel1) uniforms.iChannel1.value = this.blankTexture
    if (uniforms.iChannel2) uniforms.iChannel2.value = this.blankTexture
    if (uniforms.iChannel3) uniforms.iChannel3.value = this.blankTexture

    // Apply user uniforms
    for (const uniform of userUniforms) {
      // Create uniform if it doesn't exist
      if (!uniforms[uniform.name]) {
        uniforms[uniform.name] = { value: null }
        shader.material.needsUpdate = true
      }

      // Handle different types
      if (uniform.type === 'sampler2D') {
        if (uniform.value instanceof THREE.Texture) {
          uniforms[uniform.name].value = uniform.value
        } else if (uniform.value === null) {
          uniforms[uniform.name].value = this.blankTexture
        }
      } else if (uniform.type === 'vec2' && Array.isArray(uniform.value)) {
        if (uniforms[uniform.name].value instanceof THREE.Vector2) {
          uniforms[uniform.name].value.set(uniform.value[0], uniform.value[1])
        } else {
          uniforms[uniform.name].value = new THREE.Vector2(uniform.value[0], uniform.value[1])
        }
      } else if (uniform.type === 'vec3' && Array.isArray(uniform.value)) {
        if (uniforms[uniform.name].value instanceof THREE.Vector3) {
          uniforms[uniform.name].value.set(uniform.value[0], uniform.value[1], uniform.value[2])
        } else {
          uniforms[uniform.name].value = new THREE.Vector3(
            uniform.value[0],
            uniform.value[1],
            uniform.value[2]
          )
        }
      } else if (uniform.type === 'vec4' && Array.isArray(uniform.value)) {
        if (uniforms[uniform.name].value instanceof THREE.Vector4) {
          uniforms[uniform.name].value.set(
            uniform.value[0],
            uniform.value[1],
            uniform.value[2],
            uniform.value[3]
          )
        } else {
          uniforms[uniform.name].value = new THREE.Vector4(
            uniform.value[0],
            uniform.value[1],
            uniform.value[2],
            uniform.value[3]
          )
        }
      } else {
        uniforms[uniform.name].value = uniform.value
      }
    }

    // Canvas/video-backed sampler inputs must be re-uploaded every frame. Three
    // only re-uploads a texture whose `version` changed since its last upload in
    // THIS renderer; a producer (e.g. the emulator/webcam) bumps `needsUpdate`
    // just once per frame, and another consumer (a preview, Main Output) can
    // consume that version first — leaving the effect sampling a stale/blank GPU
    // copy. Re-assert needsUpdate here so the effect always gets the live frame.
    // (Render-target and blank textures have a null `.image`, so they're skipped.)
    for (const key in uniforms) {
      const v = uniforms[key]?.value
      if (
        v instanceof THREE.Texture &&
        (v.image instanceof HTMLCanvasElement || v.image instanceof HTMLVideoElement)
      ) {
        v.needsUpdate = true
      }
    }

    // Set the shader material on the quad
    this.quad.material = shader.material

    // Render to the target
    // Note: Don't call setSize here - the render target already has the correct size
    // setSize changes the renderer's canvas/viewport which can cause issues
    this.renderer.setRenderTarget(target)
    this.renderer.render(this.scene, this.camera)
    this.renderer.setRenderTarget(null)

    this._frame++

    return target.texture
  }

  /**
   * Render a shader directly to the internal canvas (for preview)
   */
  renderToScreen(
    shader: CompiledShaderMaterial,
    userUniforms: ThreeShaderUniform[] = [],
    width: number = this.defaultSize.width,
    height: number = this.defaultSize.height
  ): void {
    if (this._contextLost) return
    if (!shader || !shader.material) return

    // Update built-in uniforms
    const uniforms = shader.uniforms
    if (!uniforms) return

    // Guard built-in uniforms (absent on effect shaders) — see render().
    if (uniforms.iTime) uniforms.iTime.value = this._time
    if (uniforms.iResolution) uniforms.iResolution.value.set(width, height)
    if (uniforms.iMouse || uniforms.u_mouse) {
      const [mx, my, mz, mw] = shadertoyMouse(getPointer(), this._mouseClicked, width, height)
      uniforms.iMouse?.value.set(mx, my, mz, mw)
      uniforms.u_mouse?.value.set(mx, my, mz, mw)
    }
    if (uniforms.iFrame) uniforms.iFrame.value = this._frame
    if (uniforms.u_time) uniforms.u_time.value = this._time
    if (uniforms.u_resolution) uniforms.u_resolution.value.set(width, height)
    if (uniforms.u_frame) uniforms.u_frame.value = this._frame

    // Reset channels
    if (uniforms.iChannel0) uniforms.iChannel0.value = this.blankTexture
    if (uniforms.iChannel1) uniforms.iChannel1.value = this.blankTexture
    if (uniforms.iChannel2) uniforms.iChannel2.value = this.blankTexture
    if (uniforms.iChannel3) uniforms.iChannel3.value = this.blankTexture

    // Apply user uniforms
    for (const uniform of userUniforms) {
      if (!uniforms[uniform.name]) {
        uniforms[uniform.name] = { value: null }
        shader.material.needsUpdate = true
      }

      if (uniform.type === 'sampler2D') {
        uniforms[uniform.name].value =
          uniform.value instanceof THREE.Texture ? uniform.value : this.blankTexture
      } else if (uniform.type === 'vec2' && Array.isArray(uniform.value)) {
        if (!(uniforms[uniform.name].value instanceof THREE.Vector2)) {
          uniforms[uniform.name].value = new THREE.Vector2()
        }
        uniforms[uniform.name].value.set(uniform.value[0], uniform.value[1])
      } else if (uniform.type === 'vec3' && Array.isArray(uniform.value)) {
        if (!(uniforms[uniform.name].value instanceof THREE.Vector3)) {
          uniforms[uniform.name].value = new THREE.Vector3()
        }
        uniforms[uniform.name].value.set(uniform.value[0], uniform.value[1], uniform.value[2])
      } else if (uniform.type === 'vec4' && Array.isArray(uniform.value)) {
        if (!(uniforms[uniform.name].value instanceof THREE.Vector4)) {
          uniforms[uniform.name].value = new THREE.Vector4()
        }
        uniforms[uniform.name].value.set(
          uniform.value[0],
          uniform.value[1],
          uniform.value[2],
          uniform.value[3]
        )
      } else {
        uniforms[uniform.name].value = uniform.value
      }
    }

    // Set material and render
    this.quad.material = shader.material

    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width
      this.canvas.height = height
      this.renderer.setSize(width, height)
    }

    this.renderer.setRenderTarget(null)
    this.renderer.render(this.scene, this.camera)

    this._frame++
  }

  /**
   * Compile an effect shader (for post-processing like blend, blur, etc.)
   * These are simpler shaders that just process textures without Shadertoy wrapper
   */
  compileEffectShader(
    fragmentSource: string,
    effectId: string
  ): CompiledShaderMaterial | { error: string } {
    // Check cache first
    const cached = this.effectShaders.get(effectId)
    if (cached) return cached

    try {
      // Effect shaders use simple UV-based fragment shaders
      const finalFragmentSource = EFFECT_FRAGMENT_PREFIX + fragmentSource

      // Parse uniforms from the shader source
      const uniformDeclarations = fragmentSource.match(/uniform\s+(\w+)\s+(\w+)\s*;/g) || []
      const uniforms: THREE.ShaderMaterialParameters['uniforms'] = {}

      for (const decl of uniformDeclarations) {
        const match = decl.match(/uniform\s+(\w+)\s+(\w+)\s*;/)
        if (match) {
          const [, type, name] = match
          if (type === 'sampler2D') {
            uniforms[name] = { value: this.blankTexture }
          } else if (type === 'float') {
            uniforms[name] = { value: 0.0 }
          } else if (type === 'int') {
            uniforms[name] = { value: 0 }
          } else if (type === 'vec2') {
            uniforms[name] = { value: new THREE.Vector2() }
          } else if (type === 'vec3') {
            uniforms[name] = { value: new THREE.Vector3() }
          } else if (type === 'vec4') {
            uniforms[name] = { value: new THREE.Vector4() }
          }
        }
      }

      const material = new THREE.ShaderMaterial({
        vertexShader: EFFECT_VERTEX_SHADER,
        fragmentShader: finalFragmentSource,
        uniforms,
        glslVersion: THREE.GLSL1,
      })

      const result = { material, uniforms }
      this.effectShaders.set(effectId, result)
      return result
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'Effect shader compilation failed' }
    }
  }

  /**
   * Get or create a cached effect shader
   */
  getEffectShader(effectId: string): CompiledShaderMaterial | null {
    return this.effectShaders.get(effectId) || null
  }

  /**
   * Copy a Three.js Texture to a 2D canvas for display
   * For render target textures, we need to read pixels directly from the GPU
   */
  renderToCanvas(texture: THREE.Texture, targetCanvas: HTMLCanvasElement): void {
    if (this._contextLost || !texture) return

    const ctx = targetCanvas.getContext('2d')
    if (!ctx) return

    const width = targetCanvas.width
    const height = targetCanvas.height

    // A video-backed THREE.Texture does NOT upload through this offscreen Three
    // renderer — the readback comes out fully black (canvas/image sources work, but
    // HTMLVideoElement does not). Any node that reads a webcam/video feed via this
    // path (snapshot, OpenCV, live detection → convertToImageData) therefore saw a
    // black frame. Draw the video element straight to the 2D target instead, exactly
    // as the Main Output / TexturePreview components already do for live display.
    const src = texture.image
    if (src instanceof HTMLVideoElement) {
      if (src.readyState >= 2 && src.videoWidth > 0) ctx.drawImage(src, 0, 0, width, height)
      return
    }

    // Render target textures need to be read back from GPU via their render target.
    // three r184 gives a RenderTarget's texture image = {width,height,depth} (not null), so
    // the null checks alone never matched — use three's own isRenderTargetTexture flag
    // (set in core/RenderTarget.js), keeping the null checks as a fallback.
    const isRenderTargetTexture =
      (texture as THREE.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture === true ||
      texture.source?.data === null ||
      texture.image === null


    if (isRenderTargetTexture) {
      // Find the render target that owns this texture
      for (const [, target] of this.renderTargets) {
        if (target.texture === texture) {
          // readRenderTargetPixels is a synchronous GPU→CPU stall. On-screen previews (node
          // thumbnails, control panel) called this EVERY rAF for every visible texture node.
          // Throttle canvases attached to the DOM to ~PREVIEW_READBACK_FPS — they just keep
          // showing the last frame in between. Detached scratch canvases (snapshot, OpenCV,
          // AI/thermal readback, texture-to-data) need the CURRENT frame and are never throttled.
          if (targetCanvas.isConnected) {
            const now = performance.now()
            const last = this.previewReadbackAt.get(targetCanvas)
            if (last !== undefined && now - last < 1000 / PREVIEW_READBACK_FPS) return
            this.previewReadbackAt.set(targetCanvas, now)
            // A thumbnail is far smaller than what it shows: shrink it on the GPU and skip the readback.
            if (target.width > width && target.height > height) {
              this.copyViaCanvas(texture, ctx, width, height)
              return
            }
          }

          // Read pixels from render target
          const rtWidth = target.width
          const rtHeight = target.height
          const size = rtWidth * rtHeight * 4
          if (this.readbackPixels.length !== size) {
            this.readbackPixels = new Uint8Array(size)
            this.readbackFlipped = new Uint8ClampedArray(size)
          }
          const pixels = this.readbackPixels

          this.renderer.readRenderTargetPixels(target, 0, 0, rtWidth, rtHeight, pixels)

          // Create ImageData and draw to canvas
          // WebGL pixels are bottom-to-top, need to flip
          const flippedPixels = this.readbackFlipped
          for (let y = 0; y < rtHeight; y++) {
            const srcRow = (rtHeight - 1 - y) * rtWidth * 4
            const dstRow = y * rtWidth * 4
            flippedPixels.set(pixels.subarray(srcRow, srcRow + rtWidth * 4), dstRow)
          }

          const imageData = new ImageData(flippedPixels, rtWidth, rtHeight)

          // Scale to target canvas size
          if (rtWidth !== width || rtHeight !== height) {
            // Reused temp canvas at render target size
            if (!this.readbackCanvas) this.readbackCanvas = document.createElement('canvas')
            const tempCanvas = this.readbackCanvas
            if (tempCanvas.width !== rtWidth) tempCanvas.width = rtWidth
            if (tempCanvas.height !== rtHeight) tempCanvas.height = rtHeight
            const tempCtx = tempCanvas.getContext('2d')!
            tempCtx.putImageData(imageData, 0, 0)
            ctx.drawImage(tempCanvas, 0, 0, width, height)
          } else {
            ctx.putImageData(imageData, 0, 0)
          }
          return
        }
      }
    }

    // For regular textures (images, video, canvas), use MeshBasicMaterial approach
    if (!this.displayMaterial) {
      this.displayMaterial = new THREE.MeshBasicMaterial()
    }
    this.displayMaterial.map = texture
    this.displayMaterial.needsUpdate = true
    this.quad.material = this.displayMaterial

    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width
      this.canvas.height = height
      this.renderer.setSize(width, height)
    }

    this.renderer.setRenderTarget(null)
    this.renderer.render(this.scene, this.camera)

    // Copy to target canvas
    ctx.drawImage(this.canvas, 0, 0)
  }

  /**
   * Copy a texture into a 2D canvas at the texture's own size, on the GPU (the output surface,
   * E9): DOM-backed sources draw straight across; anything else is drawn into this renderer's
   * canvas and copied with drawImage. No readPixels, so no GPU→CPU stall. The canvas only
   * grows, and a viewport picks the area, so outputs of different sizes don't reallocate it.
   * Returns false when the texture has nothing to show yet.
   */
  blitToCanvas(texture: THREE.Texture, target: HTMLCanvasElement): boolean {
    if (this._contextLost || !texture) return false
    const ctx = target.getContext('2d')
    if (!ctx) return false
    const fit = (w: number, h: number) => {
      if (target.width !== w) target.width = w
      if (target.height !== h) target.height = h
    }

    const img = texture.image as unknown
    // Video textures don't upload in this context (they sample black), so draw the element.
    if (img instanceof HTMLVideoElement) {
      if (img.readyState < 2 || !img.videoWidth) return false
      fit(img.videoWidth, img.videoHeight)
      ctx.drawImage(img, 0, 0)
      return true
    }
    if (
      img instanceof HTMLCanvasElement ||
      img instanceof HTMLImageElement ||
      (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap) ||
      (typeof OffscreenCanvas !== 'undefined' && img instanceof OffscreenCanvas)
    ) {
      const w = img instanceof HTMLImageElement ? img.naturalWidth : img.width
      const h = img instanceof HTMLImageElement ? img.naturalHeight : img.height
      if (!w || !h) return false
      fit(w, h)
      ctx.clearRect(0, 0, w, h)
      ctx.drawImage(img, 0, 0)
      return true
    }

    // Render-target and data textures: { width, height } on image.
    const size = img as { width?: number; height?: number } | null
    const w = size?.width ?? 0
    const h = size?.height ?? 0
    if (!w || !h) return false

    fit(w, h)
    this.copyViaCanvas(texture, ctx, w, h)
    return true
  }

  /** `texture` as a picture `drawImage` takes: copied onto `canvas` on the GPU, or left blank with nothing to show. */
  drawable(texture: THREE.Texture, canvas: HTMLCanvasElement): HTMLCanvasElement {
    if (!this.blitToCanvas(texture, canvas)) canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
    return canvas
  }

  /** Draws a texture into this renderer's own canvas at w × h, then into a 2D canvas. No readPixels. */
  private copyViaCanvas(texture: THREE.Texture, ctx: CanvasRenderingContext2D, w: number, h: number): void {
    if (!this.blitMaterial) {
      this.blitMaterial = new THREE.ShaderMaterial({
        vertexShader: EFFECT_VERTEX_SHADER,
        // Raw copy (the renderer outputs linear, so no colour conversion), premultiplied so
        // drawImage composites alpha (keyed areas) correctly.
        fragmentShader: `uniform sampler2D map;\nvarying vec2 vUv;\nvoid main() { vec4 c = texture2D(map, vUv); gl_FragColor = vec4(c.rgb * c.a, c.a); }`,
        uniforms: { map: { value: null } },
        depthTest: false,
        depthWrite: false,
      })
    }
    this.blitMaterial.uniforms.map.value = texture

    const cw = Math.max(this.canvas.width, w)
    const ch = Math.max(this.canvas.height, h)
    if (cw !== this.canvas.width || ch !== this.canvas.height) this.renderer.setSize(cw, ch, false)

    this.quad.material = this.blitMaterial
    this.renderer.setRenderTarget(null)
    this.renderer.setViewport(0, 0, w, h)
    this.renderer.render(this.scene, this.camera)
    this.renderer.setViewport(0, 0, cw, ch)
    this.blitMaterial.uniforms.map.value = null

    ctx.clearRect(0, 0, w, h)
    // GL's viewport sits at the bottom left; the canvas copy reads top-down.
    ctx.drawImage(this.canvas, 0, ch - h, w, h, 0, 0, w, h)
  }

  /**
   * Get or create a render target for a node
   */
  private getOrCreateRenderTarget(
    nodeId: string,
    width: number,
    height: number
  ): THREE.WebGLRenderTarget {
    const key = `${nodeId}_${width}_${height}`
    let target = this.renderTargets.get(key)

    if (!target) {
      // The node changed size (source resolution / control): free its previous-size target —
      // keys embed the size, so the old one used to stay allocated forever (a full-res GPU
      // buffer leaked per resize). Tracked per exact nodeId so `${id}_h` (blur's H pass) and
      // `${id}` stay independent.
      const prevKey = this.renderTargetKeyByNode.get(nodeId)
      if (prevKey && prevKey !== key) {
        this.renderTargets.get(prevKey)?.dispose()
        this.renderTargets.delete(prevKey)
      }
      target = new THREE.WebGLRenderTarget(width, height, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
      })
      this.renderTargets.set(key, target)
      this.renderTargetKeyByNode.set(nodeId, key)
    }

    return target
  }

  /**
   * Get the texture for a node (if rendered)
   */
  getNodeTexture(nodeId: string, width?: number, height?: number): THREE.Texture | null {
    const w = width ?? this.defaultSize.width
    const h = height ?? this.defaultSize.height
    const key = `${nodeId}_${w}_${h}`
    return this.renderTargets.get(key)?.texture ?? null
  }

  /**
   * Create a Three.js Texture from an image, video, or canvas. `name` is three's `texture.name`:
   * what made it (an overlay's node), which the native port's texture handles are named by.
   */
  createTexture(source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement, name = ''): THREE.Texture {
    const texture = new THREE.Texture(source)
    texture.name = name
    texture.minFilter = THREE.LinearFilter
    texture.magFilter = THREE.LinearFilter
    texture.wrapS = THREE.ClampToEdgeWrapping
    texture.wrapT = THREE.ClampToEdgeWrapping
    texture.needsUpdate = true
    const [w, h] = sourceDimensions(source)
    texture.userData.__uploadW = w
    texture.userData.__uploadH = h
    return texture
  }

  /**
   * A texture of RGBA8 pixels made on the CPU (LUT FX's table), sampled linearly with no mipmaps.
   * `name` is what made it, as for `createTexture`.
   */
  createDataTexture(pixels: Uint8Array, width: number, height: number, name = ''): THREE.DataTexture {
    const texture = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat)
    texture.name = name
    texture.magFilter = THREE.LinearFilter
    texture.minFilter = THREE.LinearFilter
    texture.generateMipmaps = false
    texture.needsUpdate = true
    return texture
  }

  /**
   * Update an existing texture with new content.
   *
   * If the source's dimensions changed since the last upload, the texture's GPU
   * storage must be reallocated: otherwise Three texSubImage's a larger image into
   * smaller storage — the "glCopySubTextureCHROMIUM: Offset overflows texture
   * dimensions" flood that corrupts the texture for EVERY consumer (Main Output,
   * shaders, 3D), leaving it black. Disposing frees the old GPU texture so the next
   * render does a full texImage2D at the new size. (We can't detect this from
   * `texture.image` alone — callers often reuse the same canvas object and resize it
   * in place, so we track the uploaded size on the texture itself.)
   */
  updateTexture(texture: THREE.Texture, source: HTMLVideoElement | HTMLCanvasElement): void {
    const [w, h] = sourceDimensions(source)
    const prevW = texture.userData.__uploadW
    const prevH = texture.userData.__uploadH
    if ((prevW !== undefined && prevW !== w) || (prevH !== undefined && prevH !== h)) {
      texture.dispose()
    }
    texture.userData.__uploadW = w
    texture.userData.__uploadH = h
    texture.image = source
    texture.needsUpdate = true
  }

  /**
   * Create a Three.js Texture from raw WebGLTexture (for compatibility)
   */
  createTextureFromWebGL(
    webglTexture: WebGLTexture,
    width: number,
    height: number,
    reuse?: THREE.DataTexture | null
  ): THREE.Texture | null {
    // Read pixels from WebGL texture and create a DataTexture
    const gl = this.renderer.getContext()
    // A WebGLTexture from another GL context can't be attached here (isTexture is false).
    if (!gl.isTexture(webglTexture)) return null

    const fb = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, webglTexture, 0)

    const reusable =
      reuse && reuse.image.width === width && reuse.image.height === height &&
      reuse.image.data instanceof Uint8Array
    const pixels = reusable ? (reuse.image.data as Uint8Array) : new Uint8Array(width * height * 4)
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)

    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.deleteFramebuffer(fb)

    if (reusable) {
      reuse.needsUpdate = true
      return reuse
    }

    const dataTexture = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat)
    dataTexture.flipY = true
    dataTexture.needsUpdate = true

    return dataTexture
  }

  /**
   * Update time for animations
   */
  setTime(time: number): void {
    this._time = time
    // Every shader and effect node sets the same frame time, so this advances the pointer's
    // click-this-frame flag once per engine frame.
    this._mouseClicked = beginPointerFrame(time)
  }

  /**
   * Get the internal canvas
   */
  getCanvas(): HTMLCanvasElement {
    return this.canvas
  }

  /**
   * Get the WebGL context
   */
  getContext(): WebGL2RenderingContext {
    return this.renderer.getContext() as WebGL2RenderingContext
  }

  /**
   * Get the Three.js renderer (for sharing with ThreeRenderer)
   */
  getRenderer(): THREE.WebGLRenderer {
    return this.renderer
  }

  /**
   * Set default render size
   */
  setDefaultSize(width: number, height: number): void {
    this.defaultSize = { width, height }
  }

  /**
   * Delete render target for a specific node
   */
  deleteRenderTarget(nodeId: string): void {
    // Delete all render targets for this node (any size)
    for (const [key, target] of this.renderTargets) {
      if (key.startsWith(`${nodeId}_`)) {
        target.dispose()
        this.renderTargets.delete(key)
      }
    }
    for (const [id, key] of this.renderTargetKeyByNode) {
      if (!this.renderTargets.has(key)) this.renderTargetKeyByNode.delete(id)
    }
  }

  /**
   * Free the render targets of nodes that no longer exist. A target belongs to the render id it
   * was created for (a node id, or a node's own pass such as blur's `${id}_h`); `isOwned` decides
   * whether that id still has a live node. Without this, every deleted shader or effect node kept
   * its full-resolution GPU target until reload. Returns how many targets were freed.
   */
  gcRenderTargets(isOwned: (renderId: string) => boolean): number {
    let freed = 0
    for (const [renderId, key] of [...this.renderTargetKeyByNode]) {
      if (isOwned(renderId)) continue
      this.renderTargets.get(key)?.dispose()
      this.renderTargets.delete(key)
      this.renderTargetKeyByNode.delete(renderId)
      freed++
    }
    return freed
  }

  /**
   * Dispose resources for a node
   */
  disposeNode(nodeId: string): void {
    this.deleteRenderTarget(nodeId)

    // Dispose materials for this node
    const material = this.materials.get(nodeId)
    if (material) {
      material.dispose()
      this.materials.delete(nodeId)
    }
  }

  /** The underlying three renderer, for services that need GL access (async read-back). */
  getWebGLRenderer(): THREE.WebGLRenderer {
    return this.renderer
  }

  /**
   * Get the render target for a specific node (if it exists)
   * Useful for texture bridge operations
   */
  getRenderTarget(nodeId: string, width?: number, height?: number): THREE.WebGLRenderTarget | null {
    const w = width ?? this.defaultSize.width
    const h = height ?? this.defaultSize.height
    const key = `${nodeId}_${w}_${h}`
    return this.renderTargets.get(key) ?? null
  }

  /**
   * Get all render targets (for debugging/introspection)
   */
  getAllRenderTargets(): Map<string, THREE.WebGLRenderTarget> {
    return this.renderTargets
  }

  /**
   * Reset renderer state (call before rendering in shared context mode)
   */
  resetState(): void {
    this.renderer.resetState()
  }

  /**
   * Dispose all resources
   */
  dispose(): void {
    // Remove event listeners (only if we own the canvas)
    if (!this._usesSharedRenderer) {
      if (this._boundContextLost) {
        this.canvas.removeEventListener('webglcontextlost', this._boundContextLost)
      }
      if (this._boundContextRestored) {
        this.canvas.removeEventListener('webglcontextrestored', this._boundContextRestored)
      }
    }

    // Dispose render targets
    for (const target of this.renderTargets.values()) {
      target.dispose()
    }
    this.renderTargets.clear()
    this.renderTargetKeyByNode.clear()

    // Dispose materials
    for (const material of this.materials.values()) {
      material.dispose()
    }
    this.materials.clear()

    // Dispose effect shaders
    for (const shader of this.effectShaders.values()) {
      shader.material.dispose()
    }
    this.effectShaders.clear()

    // Dispose display material
    this.blitMaterial?.dispose()
    if (this.displayMaterial) {
      this.displayMaterial.dispose()
      this.displayMaterial = null
    }

    // Dispose blank texture
    this.blankTexture.dispose()

    // Dispose quad geometry
    this.quad.geometry.dispose()

    // Only dispose renderer if we own it (not shared)
    if (!this._usesSharedRenderer) {
      this.renderer.dispose()
    }
  }
}

// Singleton instance
let sharedThreeShaderRenderer: ThreeShaderRenderer | null = null

export function getThreeShaderRenderer(): ThreeShaderRenderer {
  if (!sharedThreeShaderRenderer) {
    sharedThreeShaderRenderer = new ThreeShaderRenderer()
  }
  return sharedThreeShaderRenderer
}

/** The shared renderer if it exists, without creating one (so GC never spins up a WebGL context). */
export function peekThreeShaderRenderer(): ThreeShaderRenderer | null {
  return sharedThreeShaderRenderer
}

export function disposeThreeShaderRenderer(): void {
  if (sharedThreeShaderRenderer) {
    sharedThreeShaderRenderer.dispose()
    sharedThreeShaderRenderer = null
  }
}

// Re-export THREE for convenience
export { THREE }
