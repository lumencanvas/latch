import * as THREE from 'three'
import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { wiredOrTyped } from '@/engine/wiredOrTyped'
import { markLive } from '../../shared/3d/liveObjects'
import { loadSplatFile } from '@/services/visual/sceneFiles'
import { releaseSparkRenderers, spark, sparkHook, type SplatMesh } from '@/services/visual/splats'
import declaration from '@/registry/3d/splat-3d/node'

/**
 * Gaussian Splat (parity plan 5.10): a Gaussian splat scene or object (.ply, .spz, .splat, .ksplat,
 * .sog; what Polycam, Scaniverse, Luma, KIRI, Postshot and 3DGS training export) in Scene 3D,
 * drawn by Spark through `services/visual/splats`. The output is one group for the node's life;
 * a load swaps the splats inside it. Flip and Scale go on the splats inside, so Transform 3D can
 * move the group freely.
 */

interface SplatState {
  group: THREE.Group
  hook: THREE.Mesh | null
  mesh: SplatMesh | null
  /** What is loaded or loading: source and format. */
  key: string
  /** Bumped per load: a load finishing after a newer one, or after Stop, is thrown away. */
  gen: number
  loading: boolean
  progress: number
  error: string | null
  disposed: boolean
}

export const splatStates = defineNodeState<SplatState>({
  label: 'splat-3d',
  dispose: (st) => {
    st.disposed = true
    st.group.parent?.remove(st.group)
    st.mesh?.dispose()
    st.mesh = null
    st.hook?.geometry.dispose()
    // The group left its scene above, so a scene with no other splats lets its SparkRenderer go.
    releaseSparkRenderers()
  },
})

function create(): SplatState {
  // Live: its splats arrive after it is first output, so Group 3D holds it, not a copy.
  const group = markLive(new THREE.Group())
  group.name = 'gaussian-splat'
  return {
    group,
    hook: null,
    mesh: null,
    key: '',
    gen: 0,
    loading: false,
    progress: 0,
    error: null,
    disposed: false,
  }
}

function clearMesh(st: SplatState): void {
  if (!st.mesh) return
  st.group.remove(st.mesh)
  st.mesh.dispose()
  st.mesh = null
}

const executor = (ctx: ExecutionContext) => {
  const st = splatStates.getOrCreate(ctx.nodeId, create)
  const out = new Map<string, unknown>([['object', st.group]])

  const lib = spark.get()
  if (!lib) {
    const why = spark.error()
    if (why) out.set('_error', why)
    out.set('count', 0)
    out.set('status', why ?? 'Loading Spark…')
    return out
  }

  // An empty wired URL (a cleared Textbox) leaves the typed one.
  const url = wiredOrTyped(ctx, 'url')
  const picked = ctx.controls.get('file')
  const file = !url && typeof picked === 'string' ? picked : ''
  const chosen = ctx.str('format', 'auto')
  const key = url ? `url:${url}|${chosen}` : file ? `file:${file}|${chosen}` : ''

  if (key !== st.key) {
    st.key = key
    const gen = ++st.gen
    st.error = null
    st.progress = 0
    st.loading = !!key
    if (!key) clearMesh(st)
    else {
      loadSplatFile(lib, { url, file, format: chosen }, (f) => gen === st.gen && (st.progress = f))
        .then((mesh) => {
          if (st.disposed || gen !== st.gen) {
            mesh.dispose()
            return
          }
          clearMesh(st)
          st.mesh = mesh
          st.group.add(mesh)
          if (!st.hook) {
            st.hook = sparkHook(lib)
            st.group.add(st.hook)
          }
          st.loading = false
        })
        .catch((e: unknown) => {
          if (st.disposed || gen !== st.gen) return
          st.loading = false
          // The old splats stay up while a new source loads; if it fails, what shows matches.
          clearMesh(st)
          st.error = `Couldn't load the splat: ${e instanceof Error ? e.message : String(e)}`
        })
    }
  }

  const mesh = st.mesh
  if (mesh) {
    mesh.rotation.set(ctx.bool('flip', true) ? Math.PI : 0, 0, 0)
    mesh.scale.setScalar(Math.max(0.0001, ctx.num('scale', 1)))
    mesh.opacity = Math.min(1, Math.max(0, ctx.num('opacity', 1)))
    // The splats' colours are display values, so the tint's are used as they are, not linearised.
    mesh.recolor.setStyle(ctx.str('tint', '#ffffff'), THREE.LinearSRGBColorSpace)
  }

  const count = mesh?.numSplats ?? 0
  if (st.error) out.set('_error', st.error)
  out.set('count', count)
  out.set(
    'status',
    st.error ??
      (!key
        ? 'Paste a URL or pick a file (try the Galaxy sample)'
        : st.loading
          ? `Loading…${st.progress > 0 ? ` ${Math.round(st.progress * 100)}%` : ''}`
          : `${count.toLocaleString()} splats`)
  )
  return out
}

export default defineNode({ ...declaration, executor })
