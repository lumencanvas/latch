/**
 * Spark (`@sparkjsdev/spark`, MIT, by World Labs): Gaussian splats in LATCH's three.js scenes.
 * The one module that touches Spark (parity plan §2.1); it loads with the first Gaussian Splat
 * node, a 2.7 MB chunk with its wasm and workers inside.
 *
 * Spark draws every splat in a scene through one `SparkRenderer`, a mesh that must be in that
 * scene and made with the WebGLRenderer that draws it. A splat object carries a hook (an empty
 * mesh, so three calls its `onBeforeRender`) that adds one to whichever scene it is drawn in:
 * Scene 3D, Group 3D and Render 3D need to know nothing about splats (the node marks its group
 * live, so Group 3D holds it rather than a copy), and two splat nodes in one scene share one. The first frame draws nothing; the next draws the splats.
 * `releaseSparkRenderers` takes them out again once a scene has no splats left.
 */
import * as THREE from 'three'
import { lazyModule } from '@/engine/lazyModule'

export type Spark = typeof import('@sparkjsdev/spark')
type SparkRenderer = InstanceType<Spark['SparkRenderer']>
export type SplatMesh = InstanceType<Spark['SplatMesh']>

export const spark = lazyModule<Spark>(
  'Spark, for Gaussian splats',
  () => import('@sparkjsdev/spark')
)

/** Draws nothing, writes nothing: the hook only needs three to call its `onBeforeRender`. */
const HOOK_MATERIAL = new THREE.MeshBasicMaterial({
  colorWrite: false,
  depthWrite: false,
  depthTest: false,
})

/** The SparkRenderer each scene with splats was given. */
const renderers = new Map<THREE.Scene, SparkRenderer>()

/** Mark for the objects Gaussian Splat makes, so a scene can be checked without Spark's classes. */
export const SPLAT_MARK = 'latchSplat'

/** Give `scene` one SparkRenderer for `renderer` (a new one if another renderer made the old). */
export function ensureSparkRenderer(
  lib: Spark,
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene
): SparkRenderer {
  let sr = renderers.get(scene)
  if (sr && sr.renderer !== renderer) {
    sr.parent?.remove(sr)
    sr.dispose()
    sr = undefined
  }
  if (!sr) {
    sr = new lib.SparkRenderer({ renderer })
    renderers.set(scene, sr)
  }
  if (sr.parent !== scene) scene.add(sr)
  return sr
}

/** The empty mesh that puts a SparkRenderer in whatever scene draws it. */
export function sparkHook(lib: Spark): THREE.Mesh {
  const hook = new THREE.Mesh(new THREE.BufferGeometry(), HOOK_MATERIAL)
  hook.name = 'spark-hook'
  hook.frustumCulled = false
  hook.onBeforeRender = (renderer, scene) => {
    if (scene instanceof THREE.Scene) ensureSparkRenderer(lib, renderer, scene)
  }
  return hook
}

function hasSplats(scene: THREE.Object3D): boolean {
  let found = false
  scene.traverse((o) => {
    if (o.userData[SPLAT_MARK]) found = true
  })
  return found
}

/** Take the SparkRenderer out of every scene that no longer holds a splat object, and free it. */
export function releaseSparkRenderers(): void {
  for (const [scene, sr] of renderers) {
    if (hasSplats(scene)) continue
    sr.parent?.remove(sr)
    sr.dispose()
    renderers.delete(scene)
  }
}

/** How many scenes have a SparkRenderer now (for tests). */
export function sparkRendererCount(): number {
  return renderers.size
}

/** File types Spark reads, by the Format control's values. */
export const SPLAT_FORMATS = ['ply', 'spz', 'splat', 'ksplat', 'sog'] as const
export type SplatFormat = (typeof SPLAT_FORMATS)[number]

/** A format from a file name or URL's extension, or '' when it doesn't say. */
export function splatFormatOf(name: string): SplatFormat | '' {
  const path = name.split(/[?#]/, 1)[0]
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  return (SPLAT_FORMATS as readonly string[]).includes(ext) && path.includes('.')
    ? (ext as SplatFormat)
    : ''
}

/** Spark's name for a format (`sog` is PlayCanvas's zipped SOG). */
function sparkFileType(lib: Spark, f: SplatFormat): import('@sparkjsdev/spark').SplatFileType {
  const T = lib.SplatFileType
  return f === 'ply'
    ? T.PLY
    : f === 'spz'
      ? T.SPZ
      : f === 'splat'
        ? T.SPLAT
        : f === 'ksplat'
          ? T.KSPLAT
          : T.PCSOGSZIP
}

export interface SplatSource {
  /** Fetched by Spark (with progress); or `bytes` already read, named by `fileName`. */
  url?: string
  bytes?: Uint8Array
  fileName?: string
  /** Only needed when neither the file's first bytes nor its name say (.splat, .ksplat). */
  format?: SplatFormat
}

/** Load a splat file; resolves once its splats are read. A failed load frees what it made. */
export async function loadSplat(
  lib: Spark,
  src: SplatSource,
  onProgress?: (fraction: number) => void
): Promise<SplatMesh> {
  const mesh = new lib.SplatMesh({
    url: src.url,
    fileBytes: src.bytes,
    fileName: src.fileName,
    fileType: src.format ? sparkFileType(lib, src.format) : undefined,
    onProgress: onProgress
      ? (e: ProgressEvent) => {
          if (e.lengthComputable && e.total > 0) onProgress(Math.min(1, e.loaded / e.total))
        }
      : undefined,
  })
  try {
    await mesh.initialized
  } catch (e) {
    mesh.dispose()
    throw e
  }
  mesh.userData[SPLAT_MARK] = true
  return mesh
}
