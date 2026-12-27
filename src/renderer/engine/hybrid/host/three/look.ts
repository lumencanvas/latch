/** Materials and textures for the core's 3D nodes. */
import * as THREE from 'three'
import { cloudMaterial } from '@/registry/3d/depth-mesh-3d/cloud'
import { glowPerCopy } from '@/registry/3d/instances-3d/glow'
import { quarks } from '@/services/visual/quarks'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { setColor, setParts, type Props } from './values'

/** What the core keeps of a material for itself or for another host. */
const NOT_THREES = new Set(['uuid', 'page', 'userData', 'buffers'])
/** Numbers that move every frame: three reads them as it draws, where the rest may change the shader. */
const LIVE = new Set(['opacity', 'roughness', 'metalness', 'emissiveIntensity', 'size', 'bumpScale', 'displacementScale', 'color', 'emissive'])

// ── materials ─────────────────────────────────────────────────────────────────────────────────

const NOTHING = 'void main() { discard; }'

/** three.quarks' material for a batch of billboards; nothing is drawn until the library is here. */
function particleMaterial(): THREE.ShaderMaterial {
  const material = new THREE.ShaderMaterial({ fragmentShader: NOTHING, uniforms: { map: { value: null }, mapTransform: { value: new THREE.Matrix3() } } })
  void quarks.load().then((lib) => {
    const layers = new THREE.Layers()
    const batch = new lib.SpriteBatch({
      instancingGeometry: new THREE.PlaneGeometry(1, 1),
      renderMode: lib.RenderMode.BillBoard,
      renderOrder: 0,
      material: new THREE.MeshBasicMaterial({ map: new THREE.Texture(), transparent: true }),
      uTileCount: 1,
      vTileCount: 1,
      blendTiles: false,
      softParticles: false,
      softNearFade: 0,
      softFarFade: 0,
      layers,
    })
    const made = batch.material as THREE.ShaderMaterial
    Object.assign(material, { vertexShader: made.vertexShader, fragmentShader: made.fragmentShader, defines: made.defines, needsUpdate: true })
    made.dispose()
    batch.geometry.dispose()
  }, () => {})
  return material
}

export function buildMaterial(kind: string, p: Props): THREE.Material {
  if (kind === 'ShaderMaterial') return 'uScatter' in (p.uniforms as object) ? cloudMaterial() : particleMaterial()
  return new (THREE as unknown as Record<string, new () => THREE.Material>)[kind]()
}

export function writeMaterial(material: THREE.Material, p: Props): void {
  const m = material as unknown as Record<string, unknown>
  let reshade = false
  for (const [key, v] of Object.entries(p)) {
    if (key === 'uniforms') writeUniforms(material as THREE.ShaderMaterial, v as Props)
    else if (key === 'instanceGlow') {
      if (v) glowPerCopy(material)
    } else if (!key.startsWith('_') && !NOT_THREES.has(key)) {
      const old = m[key]
      if (old instanceof THREE.Color) setColor(old, v)
      else if (old instanceof THREE.Vector2) setParts(old, v)
      else m[key] = v
      reshade ||= !LIVE.has(key)
    }
  }
  if (reshade) material.needsUpdate = true
}

function writeUniforms(material: THREE.ShaderMaterial, values: Props): void {
  for (const [name, v] of Object.entries(values)) {
    const uniform = (material.uniforms[name] ??= { value: null })
    const old = uniform.value as unknown
    if (old instanceof THREE.Color) setColor(old, v)
    else if (old instanceof THREE.Matrix3 && Array.isArray(v)) old.fromArray(v as number[])
    else uniform.value = v
  }
}

// ── textures ──────────────────────────────────────────────────────────────────────────────────

/** A picture drawn for a texture (a soft dot), as the calls that draw it. */
interface Drawn {
  canvas: [number, number]
  ops: [string, ...unknown[]][]
}
const isDrawn = (v: unknown): v is Drawn => Array.isArray((v as Drawn | null)?.ops)

function drawn({ canvas: [width, height], ops }: Drawn): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.height = height
  canvas.width = width
  const g = canvas.getContext('2d')
  let gradient: CanvasGradient | null = null
  if (g) {
    for (const [name, ...args] of ops) {
      if (name === 'createRadialGradient') gradient = g.createRadialGradient(...(args.slice(1) as Parameters<CanvasRenderingContext2D['createRadialGradient']>))
      else if (name === 'addColorStop') gradient?.addColorStop(args[1] as number, args[2] as string)
      else if (name === 'set') g.fillStyle = gradient ?? ''
      else if (name === 'fillRect') g.fillRect(...(args as [number, number, number, number]))
    }
  }
  return canvas
}

const isElement = (v: unknown): v is HTMLCanvasElement | HTMLVideoElement => v instanceof HTMLCanvasElement || v instanceof HTMLVideoElement

export function buildTexture(kind: string, p: Props): THREE.Texture {
  if (kind === 'VideoTexture') return new THREE.VideoTexture(p.image as HTMLVideoElement)
  if (kind === 'DataTexture') return new THREE.DataTexture()
  if (kind === 'CanvasTexture') return new THREE.CanvasTexture(isDrawn(p.image) ? drawn(p.image) : document.createElement('canvas'))
  return new THREE.Texture()
}

/**
 * The texture itself where it can be drawn in any context: one of a picture that isn't redrawn. What the
 * shader renderer drew is in its own context, so the 3D one has a canvas of it instead.
 */
export function portable(p: Props): THREE.Texture | undefined {
  const t = p.image
  return t instanceof THREE.Texture && !t.isRenderTargetTexture && !isElement(t.image) ? t : undefined
}

function pictureOf(texture: THREE.Texture, image: unknown): unknown {
  if (!(image instanceof THREE.Texture)) return image
  const source = image.image as unknown
  if (isElement(source)) return source
  // Its own canvas, unless what it showed last was someone else's.
  const size = source as { width?: number; height?: number } | null
  const canvas = canvases.get(texture) ?? document.createElement('canvas')
  canvases.set(texture, canvas)
  const [width, height] = [size?.width || 512, size?.height || 512]
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  getThreeShaderRenderer().renderToCanvas(image, canvas)
  return canvas
}
/** The canvas each texture of a shader's picture is read back into. */
const canvases = new WeakMap<THREE.Texture, HTMLCanvasElement>()

const TEXTURE_VALUES = ['wrapS', 'wrapT', 'magFilter', 'minFilter', 'format', 'type', 'anisotropy', 'rotation', 'mapping', 'flipY', 'generateMipmaps', 'premultiplyAlpha', 'colorSpace', 'name', 'channel', 'userData'] as const

export function writeTexture(texture: THREE.Texture, p: Props): void {
  const t = texture as unknown as Record<string, unknown>
  for (const key of TEXTURE_VALUES) if (key in p) t[key] = p[key]
  if (Array.isArray(p.repeat)) setParts(texture.repeat, p.repeat)
  if (Array.isArray(p.offset)) setParts(texture.offset, p.offset)
  if (Array.isArray(p.matrix)) {
    texture.matrixAutoUpdate = false
    texture.matrix.fromArray(p.matrix as number[])
  }
  if (p.image && !isDrawn(p.image) && !Array.isArray(p.image)) texture.image = pictureOf(texture, p.image)
  if (p.version !== undefined) {
    if ((p.version as number) > 0) texture.needsUpdate = true
    texture.version = p.version as number
  }
}
