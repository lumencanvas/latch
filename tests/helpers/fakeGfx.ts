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
 */
import * as THREE from 'three'
import type { NetCall, NetEvent } from './vectorFormat'
import { beginPointerFrame, getPointer, shadertoyMouse } from '@/services/input/pointer'

const HANDLE = Symbol.for('latch.handle')
const DEFAULT_SIZE = 512

type Uniform = { name: string; type: string; value: unknown }
type Material = { material: { dispose(): void; needsUpdate?: boolean }; uniforms: Record<string, { value: unknown }> }

/** FNV-1a (32-bit) over the UTF-8 bytes, as 8 hex digits: a shader's source in the log. */
export function sourceHash(text: string): string {
  let h = 0x811c9dc5
  for (const b of new TextEncoder().encode(text)) {
    h ^= b
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/**
 * A `THREE.Texture` (to `instanceof`) with its size on `image`. Not constructed: three's constructor
 * draws `Math.random` for a uuid, which the recorder would log as the node's own draws.
 */
function named(name: string, width: number, height: number): THREE.Texture {
  const t = Object.create(THREE.Texture.prototype) as THREE.Texture
  Object.defineProperty(t, 'image', { value: { width, height }, writable: true })
  ;(t as unknown as Record<symbol, string>)[HANDLE] = `texture#${name}`
  return t
}

export class FakeGfx {
  private time = 0
  private frame = 0
  private clicked = false
  private lost = false
  private compileFail: string | null = null
  /** Render targets by `${id}_${w}_${h}`, each render id's current key, and how many each id made. */
  private targets = new Map<string, THREE.Texture>()
  private keyOf = new Map<string, string>()
  private made = new Map<string, number>()
  private stories = new Map<string, THREE.Texture>()

  constructor(private readonly log: (call: NetCall) => void) {}

  reset(): void {
    this.time = 0
    this.frame = 0
    this.clicked = false
    this.lost = false
    this.compileFail = null
    this.targets.clear()
    this.keyOf.clear()
    this.made.clear()
    this.stories.clear()
  }

  /** A script event for the renderer. `texture` events are facts the replay needs (kept `before`). */
  script(e: NetEvent): boolean {
    if ('texture' in e) {
      const [name, w, h] = e.texture
      this.stories.set(name, named(name, w, h))
    } else if ('gfxCompileFail' in e) this.compileFail = e.gfxCompileFail
    else if ('gfxLost' in e) this.lost = e.gfxLost
    else return false
    return true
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
    compileShader: (code: string, _vertex?: string, _shadertoy?: boolean, _defs?: unknown): Material | { error: string } => {
      const error = this.compileFail
      this.compileFail = null
      this.log(['gfxCompile', sourceHash(code), error])
      if (error !== null) return { error }
      return { material: { dispose: () => {} }, uniforms: {} }
    },
    render: (_shader: Material, user: Uniform[], id: string, width?: number, height?: number): THREE.Texture | null => {
      // The real renderer falls back to `u_texture`'s size when a size is missing; no preset has one.
      const w = width ?? DEFAULT_SIZE
      const h = height ?? DEFAULT_SIZE
      const uniforms = user.map((u) => [u.name, u.type, u.type === 'sampler2D' ? (u.value instanceof THREE.Texture ? u.value : null) : u.value])
      if (this.lost) {
        // A lost context renders nothing and sets nothing; what the node asked for is still logged.
        this.log(['gfxRender', id, { w, h, uniforms }, null])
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
      this.log(['gfxRender', id, { w, h, time: this.time, frame: this.frame, mouse, uniforms }, target])
      this.frame++
      return target
    },
    /** A canvas or video source: none reach a native node, so a story never has one. */
    createTexture: (): never => {
      throw new Error('fakeGfx: a canvas or video source (no native node sees one)')
    },
    updateTexture: (): void => {},
    createTextureFromWebGL: (): null => null,
    /** `disposeVisualNode`: every target whose key starts `${id}_` (its passes' too). */
    disposeNode: (id: string): void => {
      this.log(['gfxFree', id])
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
