import { defineNode } from '@/engine/defineNode'
import { defineNodeState } from '@/engine/nodeState'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import type * as THREE from 'three'
import { aiInference } from '@/services/ai/AIInference'
import { maskHas } from '@/services/ai/segmentEverything'
import { reportModelNeed, clearModelNeed } from '@/services/ai/modelNeeds'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { liveRunDue, liveRunStarted, liveRunFinished, pendingOperations, isNodeDisposed, getCached, setCached, triggerFired, convertToImageData, isSupportedImageInput } from '../shared'

/**
 * Segment Everything (parity 7.4): every object in the picture as a coloured segment, on SlimSAM,
 * the model Segment Anything already uses (Apache-2.0; FastSAM was the plan's pick but is AGPL
 * upstream). The maths is in `services/ai/segmentEverything.ts`; this node turns its label map into
 * textures and a list.
 */
export interface SegmentResult {
  width: number
  height: number
  labels: Uint8Array
  /** Each segment's whole mask, a bitset (the label map hides parts under smaller segments). */
  masks?: Uint8Array[]
  segments: Array<{ score: number; area: number; box: [number, number, number, number] }>
}

/** One segment in the list output: a Detection (label, score, box in source pixels) plus its area. */
export interface SegmentItem {
  label: string
  index: number
  score: number
  /** Fraction of the picture (0–1). */
  area: number
  box: { xmin: number; ymin: number; xmax: number; ymax: number }
}

interface EverythingState {
  canvases: { segments: HTMLCanvasElement; overlay: HTMLCanvasElement; mask: HTMLCanvasElement }
  textures: { segments: THREE.Texture | null; overlay: THREE.Texture | null; mask: THREE.Texture | null }
  /** What the textures were last built from: result, mask index and overlay opacity. */
  built: { from: unknown; index: number; opacity: number }
}

export const everythingStates = defineNodeState<EverythingState>({
  label: 'segment-everything',
  dispose: (st) => {
    for (const t of Object.values(st.textures)) t?.dispose()
    for (const c of Object.values(st.canvases)) c.width = c.height = 0
  },
})

const definition: NodeDefinition = {
  id: 'segment-everything',
  name: 'Segment Everything',
  version: '1.0.0',
  category: 'ai',
  description: 'Finds every object in a picture: a coloured map of the segments, their list, and any one as a mask (SlimSAM, on-device).',
  icon: 'shapes',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'source', type: 'texture', label: 'Source' },
    { id: 'index', type: 'number', label: 'Mask Index' },
    { id: 'trigger', type: 'trigger', label: 'Trigger' },
  ],
  outputs: [
    { id: 'segments', type: 'texture', label: 'Segments' },
    { id: 'overlay', type: 'texture', label: 'Overlay' },
    { id: 'mask', type: 'texture', label: 'Mask' },
    { id: 'list', type: 'data', label: 'Segment List' },
    { id: 'count', type: 'number', label: 'Count' },
    { id: 'loading', type: 'boolean', label: 'Loading' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'perSide', type: 'number', label: 'Points per Side', default: 8, description: 'A grid of this many points across and down asks the model what is under each: more finds smaller things, but takes longer', props: { min: 2, max: 16, step: 1 } },
    { id: 'minScore', type: 'slider', label: 'Min Confidence', default: 0.8, props: { min: 0.5, max: 1, step: 0.01 } },
    { id: 'minSize', type: 'slider', label: 'Min Size (%)', default: 0.5, description: 'Leave out segments smaller than this share of the picture', props: { min: 0, max: 20, step: 0.1 } },
    { id: 'maxSegments', type: 'number', label: 'Max Segments', default: 32, props: { min: 1, max: 64, step: 1 } },
    { id: 'index', type: 'number', label: 'Mask Index', default: 0, description: 'Which segment the Mask output shows: 0 is the largest', props: { min: 0, max: 63, step: 1 } },
    { id: 'opacity', type: 'slider', label: 'Overlay Opacity', default: 0.5, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'interval', type: 'number', label: 'Frame Interval', default: 60, description: 'Look at the picture again every this many frames (a still one is only run again when it changes; Trigger runs it now)', props: { min: 1, max: 600, step: 1 } },
  ],
  tags: ['segment', 'segmentation', 'everything', 'sam', 'slimsam', 'automatic mask', 'objects', 'mask', 'regions', 'ai', 'vision'],
  info: {
    overview:
      'Finds every object in an image or video frame without being told where to look. It asks Segment Anything (SlimSAM, ~40 MB, the same model as the Segment Anything node) about a grid of points, keeps the confident answers and drops the duplicates. Outputs a coloured map of the segments, the picture with them laid over it, one segment as a mask, and the list (each with its box, score and size).',
    tips: [
      'Segments are numbered by size: Mask Index 0 is the largest. Wire a counter or a Cue List into Mask Index to step through them.',
      'More points per side finds smaller things: 8 asks 64 questions, 16 asks 256 (each new picture is about 2–3 s more on top, on a laptop GPU).',
      'It is slow on video (seconds per run on most machines): raise Frame Interval, or run it on Trigger.',
      'The Segment List works where object detections do: each item has a label, a score and a box in pixels.',
    ],
    pairsWith: ['segment-anything', 'blend', 'image-loader', 'webcam', 'main-output'],
  },
}

export const segmentEverythingExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  const source = ctx.inputs.get('source')
  const model = (ctx.controls.get('model') as string) || aiInference.getDefaultModel('mask-generation')
  const perSide = Math.round(clamp(ctx.num('perSide', 8), 2, 16))
  const minScore = clamp(ctx.num('minScore', 0.8), 0, 1)
  const minArea = clamp(ctx.num('minSize', 0.5), 0, 100) / 100
  const maxSegments = Math.round(clamp(ctx.num('maxSegments', 32), 1, 64))
  const index = Math.max(0, Math.floor(ctx.num('index', 0)))
  const opacity = clamp(ctx.num('opacity', 0.5), 0, 1)
  const interval = Math.max(1, ctx.num('interval', 60))

  const st = everythingStates.getOrCreate(ctx.nodeId, () => ({
    canvases: { segments: document.createElement('canvas'), overlay: document.createElement('canvas'), mask: document.createElement('canvas') },
    textures: { segments: null, overlay: null, mask: null },
    built: { from: null, index: -1, opacity: -1 },
  }))
  const fired = triggerFired(ctx.nodeId, ctx.inputs.get('trigger'))
  const runError = getCached<string | null>(`${ctx.nodeId}:segError`, null) ?? ''
  const latest = getCached<{ res: SegmentResult; image: ImageData } | null>(`${ctx.nodeId}:result`, null)
  const emit = (loading: boolean, error: string) => {
    outputs.set('segments', st.textures.segments)
    outputs.set('overlay', st.textures.overlay)
    // The node's own preview shows the overlay (TexturePreview reads `_display` first).
    if (st.textures.overlay) outputs.set('_display', st.canvases.overlay)
    outputs.set('mask', st.textures.mask)
    const list = latest ? segmentList(latest.res, latest.image.width, latest.image.height) : []
    outputs.set('list', list)
    outputs.set('count', list.length)
    outputs.set('loading', loading)
    outputs.set('error', error)
    return outputs
  }

  if (!isSupportedImageInput(source)) {
    if (source) outputs.set('_error', 'Unsupported source. Connect a texture or video feed.')
    return emit(pendingOperations.has(ctx.nodeId), runError)
  }

  if (!aiInference.isModelLoaded('mask-generation', model)) {
    reportModelNeed(ctx.nodeId, 'mask-generation', model)
    const downloading = aiInference.getModelInfo('mask-generation', model)?.state === 'loading'
    return emit(downloading, downloading ? '' : 'Model not loaded. Open AI Model Manager to load.')
  }
  clearModelNeed(ctx.nodeId)

  // The encoder pass is the slow part: a new picture on the interval or Trigger; changed settings
  // alone decode again against the same picture.
  const lastFrame = getCached<number>(`${ctx.nodeId}:lastFrame`, -1)
  const encoded = getCached<{ image: ImageData; print: number } | null>(`${ctx.nodeId}:encoded`, null)
  const imageDue = fired || !encoded || lastFrame < 0 || ctx.frameCount - lastFrame >= interval
  const settings = `${perSide}|${minScore}|${minArea}|${maxSegments}`
  const settingsChanged = settings !== getCached<string>(`${ctx.nodeId}:settings`, '')
  if (!pendingOperations.has(ctx.nodeId) && liveRunDue(ctx.nodeId, imageDue || settingsChanged, ctx.deltaTime)) {
    let image: ImageData | null = null
    let reuse = false
    if (imageDue) {
      setCached(`${ctx.nodeId}:lastFrame`, ctx.frameCount)
      const frame = convertToImageData(source)
      const print = frame ? fingerprint(frame) : 0
      // On the interval, a picture that hasn't changed (a still image) isn't encoded again.
      const same = !fired && !!encoded && !!frame && print === encoded.print && frame.width === encoded.image.width && frame.height === encoded.image.height
      if (frame && !same) {
        image = frame
        setCached(`${ctx.nodeId}:encoded`, { image: frame, print })
      } else if (same && settingsChanged) {
        image = encoded!.image
        reuse = true
      }
    } else if (encoded) {
      // Only the settings changed: decode against the picture that was encoded, not a newer frame.
      image = encoded.image
      reuse = true
    }
    if (image) {
      const sent = image
      setCached(`${ctx.nodeId}:settings`, settings)
      liveRunStarted(ctx.nodeId)
      const startedAt = performance.now()
      const op = (async () => {
        try {
          // The worker gets a copy (its pixels are transferred); the original is kept for the overlay.
          const res = await aiInference.segmentEverything(new ImageData(new Uint8ClampedArray(sent.data), sent.width, sent.height), {
            perSide, minScore, minArea, maxSegments, modelId: model, reuseEmbedding: reuse, key: ctx.nodeId,
          })
          liveRunFinished(ctx.nodeId, performance.now() - startedAt)
          if (isNodeDisposed(ctx.nodeId)) return
          setCached(`${ctx.nodeId}:result`, { res, image: sent })
          setCached(`${ctx.nodeId}:segError`, null)
        } catch (error) {
          setCached(`${ctx.nodeId}:segError`, error instanceof Error ? error.message : String(error))
        } finally {
          pendingOperations.delete(ctx.nodeId)
        }
      })()
      pendingOperations.set(ctx.nodeId, op)
    }
  }

  if (latest && (st.built.from !== latest || st.built.index !== index || st.built.opacity !== opacity)) {
    st.built = { from: latest, index, opacity }
    buildTextures(st, latest.res, latest.image, index, opacity)
  }
  return emit(pendingOperations.has(ctx.nodeId), runError)
}

/** A cheap check for "the same picture": a hash of about 4,000 pixels spread over it. */
export function fingerprint(image: ImageData): number {
  const d = image.data
  const step = Math.max(4, Math.floor(d.length / 4096 / 4) * 4)
  let h = 2166136261
  for (let i = 0; i < d.length; i += step) h = Math.imul(h ^ (d[i] | (d[i + 1] << 8) | (d[i + 2] << 16)), 16777619)
  return h >>> 0
}

function clamp(v: number, lo: number, hi: number): number {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo
}

/** The list output: each segment as a Detection (box in source pixels), largest first. */
export function segmentList(res: SegmentResult, width: number, height: number): SegmentItem[] {
  return res.segments.map((s, k) => ({
    label: `segment ${k}`,
    index: k,
    score: s.score,
    area: s.area,
    box: { xmin: s.box[0] * width, ymin: s.box[1] * height, xmax: s.box[2] * width, ymax: s.box[3] * height },
  }))
}

/** Segment k's colour: hues a golden angle apart, so neighbours in the list differ. */
export function segmentColor(k: number): [number, number, number] {
  const h = ((k * 137.508) % 360) / 60
  const s = 0.7, l = 0.55
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs((h % 2) - 1))
  const m = l - c / 2
  const [r, g, b] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x]
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)]
}

/**
 * The three pictures at the label map's size: Segments (each segment's colour, clear elsewhere),
 * Overlay (the source with the colours over it at `opacity`) and Mask (segment `index` white on black).
 */
export function segmentPixels(res: SegmentResult, image: ImageData, index: number, opacity: number): { segments: Uint8ClampedArray; overlay: Uint8ClampedArray; mask: Uint8ClampedArray } {
  const { width, height, labels } = res
  const n = width * height
  const segments = new Uint8ClampedArray(n * 4)
  const overlay = new Uint8ClampedArray(n * 4)
  const mask = new Uint8ClampedArray(n * 4)
  const colors = res.segments.map((_, k) => segmentColor(k))
  const bits = res.masks?.[index]
  const inMask = (i: number) => (res.masks ? maskHas(bits, i) : labels[i] === index + 1)
  for (let i = 0; i < n; i++) {
    const x = i % width, y = (i / width) | 0
    const si = (Math.min(image.height - 1, Math.floor((y * image.height) / height)) * image.width + Math.min(image.width - 1, Math.floor((x * image.width) / width))) * 4
    const label = labels[i]
    const c = label ? colors[label - 1] : null
    for (let ch = 0; ch < 3; ch++) {
      const src = image.data[si + ch]
      segments[i * 4 + ch] = c ? c[ch] : 0
      overlay[i * 4 + ch] = c ? src + (c[ch] - src) * opacity : src
      mask[i * 4 + ch] = inMask(i) ? 255 : 0
    }
    segments[i * 4 + 3] = c ? 255 : 0
    overlay[i * 4 + 3] = 255
    mask[i * 4 + 3] = 255
  }
  return { segments, overlay, mask }
}

function buildTextures(st: EverythingState, res: SegmentResult, image: ImageData, index: number, opacity: number) {
  const px = segmentPixels(res, image, index, opacity)
  const renderer = getThreeShaderRenderer()
  for (const key of ['segments', 'overlay', 'mask'] as const) {
    const canvas = st.canvases[key]
    canvas.width = res.width
    canvas.height = res.height
    canvas.getContext('2d')?.putImageData(new ImageData(px[key] as Uint8ClampedArray<ArrayBuffer>, res.width, res.height), 0, 0)
    if (st.textures[key]) renderer.updateTexture(st.textures[key]!, canvas)
    else st.textures[key] = renderer.createTexture(canvas)
  }
}

export default defineNode({ definition, executor: segmentEverythingExecutor, models: [{ task: 'mask-generation' }] })
