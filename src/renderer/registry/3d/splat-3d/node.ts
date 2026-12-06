import * as THREE from 'three'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { wiredOrTyped } from '@/engine/wiredOrTyped'
import { markLive } from '../liveObjects'
import { assetStorageManager } from '@/services/assets/AssetStorage'
import { assetStorage } from '@/services/database'
import { isSampleId, sampleById } from '@/services/assets/samples'
import {
  loadSplat,
  releaseSparkRenderers,
  spark,
  sparkHook,
  splatFormatOf,
  type SplatFormat,
  type SplatMesh,
  type SplatSource,
} from '@/services/visual/splats'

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

/** A library file or sample, read here and named, so Spark can tell its type. */
async function readFile(id: string): Promise<SplatSource> {
  const href = await assetStorageManager.getAssetUrl(id)
  if (!href) throw new Error("the file isn't in this browser's library")
  const fileName = isSampleId(id)
    ? (sampleById(id)?.file ?? '')
    : ((await assetStorage.getById(id))?.name ?? '')
  const res = await fetch(href)
  if (!res.ok) throw new Error(`the file didn't load (${res.status})`)
  return { bytes: new Uint8Array(await res.arrayBuffer()), fileName }
}

function clearMesh(st: SplatState): void {
  if (!st.mesh) return
  st.group.remove(st.mesh)
  st.mesh.dispose()
  st.mesh = null
}

const FORMATS = ['auto', 'ply', 'spz', 'splat', 'ksplat', 'sog'] as const

const definition: NodeDefinition = {
  id: 'splat-3d',
  name: 'Gaussian Splat',
  version: '1.0.0',
  category: '3d',
  description: 'A Gaussian splat scan (.ply, .spz, .splat, .sog) in a 3D scene',
  icon: 'sparkles',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'url', type: 'string', label: 'URL', description: 'Overrides the URL control' }],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object' },
    { id: 'count', type: 'number', label: 'Splats', description: 'How many splats it has' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    { id: 'url', type: 'text', label: 'URL', default: '' },
    {
      id: 'file',
      type: 'asset-picker',
      label: 'or a file',
      default: null,
      description: 'A splat file from your library, or the Galaxy sample; a URL overrides it',
      props: { assetType: 'all', samples: 'splat' },
    },
    {
      id: 'format',
      type: 'select',
      label: 'Format',
      default: 'auto',
      description:
        "Auto reads it from the file (and its name for .splat and .ksplat); choose one when a URL doesn't say",
      props: {
        options: [
          { value: 'auto', label: 'Auto' },
          { value: 'ply', label: 'PLY' },
          { value: 'spz', label: 'SPZ' },
          { value: 'splat', label: 'SPLAT' },
          { value: 'ksplat', label: 'KSPLAT' },
          { value: 'sog', label: 'SOG (PlayCanvas)' },
        ],
      },
    },
    {
      id: 'flip',
      type: 'toggle',
      label: 'Flip Upright',
      default: true,
      description:
        'Most scans come in upside down (their y points down); turn this off if yours stands the right way up',
    },
    {
      id: 'scale',
      type: 'number',
      label: 'Scale',
      default: 1,
      props: { min: 0.001, max: 1000, step: 0.1 },
    },
    {
      id: 'opacity',
      type: 'slider',
      label: 'Opacity',
      default: 1,
      props: { min: 0, max: 1, step: 0.01 },
    },
    {
      id: 'tint',
      type: 'color',
      label: 'Tint',
      default: '#ffffff',
      description: 'Multiplies every splat’s colour',
    },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'text', bind: 'url', label: 'URL' }] },
      {
        widgets: [{ type: 'asset', bind: 'file', label: 'or a file', props: { assetType: 'all' } }],
      },
      {
        widgets: [
          { type: 'select', bind: 'format', label: 'Format' },
          { type: 'toggle', bind: 'flip', label: 'Flip Upright' },
        ],
      },
      {
        widgets: [
          { type: 'number', bind: 'scale', label: 'Scale' },
          { type: 'color', bind: 'tint', label: 'Tint' },
        ],
      },
      { widgets: [{ type: 'slider', bind: 'opacity', label: 'Opacity' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: [
    'gaussian splat',
    'splat',
    '3dgs',
    'gaussian splatting',
    'scan',
    'photogrammetry',
    'radiance field',
    'nerf',
    'ply',
    'spz',
    'polycam',
    'scaniverse',
    'luma',
    'spark',
    'point cloud',
    '3d',
  ],
  info: {
    overview:
      "Shows a Gaussian splat in Scene 3D: a scan made of millions of soft, coloured blobs that looks like a photo from every side. Load a .ply, .spz, .splat, .ksplat or .sog from a URL or your library (Polycam, Scaniverse, Luma, KIRI Engine, Postshot and 3DGS training export these), or try the Galaxy sample. Wire Object into Scene 3D, through Transform 3D to move it. Splats mix with meshes, lights don't change them (their light is baked in), and several splats in one scene sort together. Drawn by Spark, which loads with the first Gaussian Splat node.",
    tips: [
      "If it comes in upside down, toggle Flip Upright; scans' sizes vary, so set Scale (or move the camera) to frame it.",
      'Big scans are millions of splats: a phone may need a smaller one. Splats shows how many there are.',
      'Host files where CORS allows them (or put them in your library): a page on another site can only load what that site allows.',
      'Opacity fades it in and out; Tint multiplies its colours (white leaves them as scanned).',
    ],
    pairsWith: ['scene-3d', 'transform-3d', 'camera-3d', 'render-3d', 'depth-mesh-3d'],
  },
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
  const format =
    (FORMATS as readonly string[]).includes(chosen) && chosen !== 'auto'
      ? (chosen as SplatFormat)
      : undefined
  const key = url ? `url:${url}|${chosen}` : file ? `file:${file}|${chosen}` : ''

  if (key !== st.key) {
    st.key = key
    const gen = ++st.gen
    st.error = null
    st.progress = 0
    st.loading = !!key
    if (!key) clearMesh(st)
    else {
      const source: Promise<SplatSource> = url
        ? Promise.resolve({ url, format: format ?? (splatFormatOf(url) || undefined) })
        : readFile(file).then((s) => ({ ...s, format }))
      source
        .then((src) => loadSplat(lib, src, (f) => gen === st.gen && (st.progress = f)))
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

export default defineNode({ definition, executor })
