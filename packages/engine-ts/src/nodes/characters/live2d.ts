import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { assetStorageManager } from '@/services/assets/AssetStorage'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import type * as THREE from 'three'
import { ease } from '@/registry/characters/avatar-face/logic'
import {
  armParams,
  ARM_PARTS,
  eyesTracked,
  faceParams,
  findMotion,
  matchName,
  motionNames,
  paramValues,
  type HeadRotation,
} from '@/registry/characters/live2d/drive'
import { filesFromUrl, filesFromZip, isZip, type ModelFiles } from '@/registry/characters/live2d/files'
import type { Live2DView } from '@/registry/characters/live2d/runtime'
import { live2dRenderer } from '@/registry/characters/live2d/renderer'
import declaration from '@/registry/characters/live2d/node'

/**
 * Live2D (installations plan, 1.14.0): a Cubism model, the 2D characters VTubers use, drawn into
 * its own WebGL canvas and handed on as a texture. Face Mesh moves its head, eyes, brows and mouth;
 * Lip Sync's Open its mouth; Speech Actions its expressions and motions. The model is the person's
 * own: a .zip of the folder Cubism exports, or the URL of its .model3.json. Live2D's Web Framework
 * and Cubism Core load with the first Live2D node (`runtime.ts`).
 */

const looksLikeUrl = (s: string) => /^(https?:|blob:|data:|\/)/.test(s)

interface Live2DRig {
  source: string
  size: string
  /** Bumped by every load and release: a load that finishes under an older number is thrown away. */
  gen: number
  loading: boolean
  error: string
  name: string
  view: Live2DView | null
  texture: THREE.Texture | null
  /** The expression set last (null: none). */
  expression: string | null
  /** A tracked face's parameters, eased. */
  face: Map<string, number>
  /** Why the last Play played nothing (until the next Play). */
  motionNote: string
  viewFailed: boolean
}

function releaseView(rig: Live2DRig): void {
  rig.gen++
  rig.loading = false
  try {
    rig.view?.dispose()
  } catch (e) {
    console.warn('[live2d] dispose failed:', e)
  }
  rig.view = null
  rig.texture?.dispose()
  rig.texture = null
  rig.expression = null
}

export const live2dRigs = defineNodeState<Live2DRig>({ label: 'live2d', dispose: releaseView })

async function filesFor(source: string): Promise<ModelFiles> {
  if (looksLikeUrl(source) && !source.startsWith('blob:')) {
    if (/\.zip(\?|#|$)/i.test(source)) {
      const res = await fetch(source)
      if (!res.ok) throw new Error(`${source} answered ${res.status}`)
      return filesFromZip(await res.arrayBuffer())
    }
    return filesFromUrl(source)
  }
  const url = looksLikeUrl(source) ? source : await assetStorageManager.getAssetUrl(source)
  if (!url) throw new Error("the file isn't in this browser's library")
  const bytes = await (await fetch(url)).arrayBuffer()
  if (!isZip(bytes))
    throw new Error(
      'a model from the library has to be a .zip of its folder (its .model3.json names the other files)'
    )
  return filesFromZip(bytes)
}

async function load(rig: Live2DRig, view: Live2DView, source: string): Promise<void> {
  const gen = ++rig.gen
  rig.loading = true
  rig.error = ''
  try {
    const files = await filesFor(source)
    if (gen !== rig.gen) return
    await view.load(files, () => gen === rig.gen)
    if (gen !== rig.gen) return
    rig.name = files.name
    rig.expression = null
    rig.motionNote = ''
  } catch (e) {
    console.warn('[live2d] loading', source, e)
    if (gen === rig.gen) {
      rig.error = e instanceof Error ? e.message : String(e)
      // Not the last model under the new one's name: its lists would go on feeding Speech Actions.
      view.unload()
      rig.expression = null
    }
  } finally {
    if (gen === rig.gen) rig.loading = false
  }
}

const parameterSets = new WeakMap<object, ReadonlySet<string>>()
/** The model's parameter ids as a set, made once per loaded model. */
function parameterSet(info: { parameters: string[] }): ReadonlySet<string> {
  let set = parameterSets.get(info)
  if (!set) parameterSets.set(info, (set = new Set(info.parameters)))
  return set
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const out = new Map<string, unknown>([
    ['texture', null],
    ['ready', false],
    ['status', ''],
    ['expressions', []],
    ['motions', []],
    ['parameters', []],
  ])
  const asset = ctx.controls.get('file')
  const url = ctx.str('url', '').trim()
  const source = url || (typeof asset === 'string' ? asset : '')

  const rt = live2dRenderer.get()
  if (!rt) {
    const why = live2dRenderer.error()
    out.set('status', why ?? (source ? 'Loading Live2D…' : ''))
    if (why) out.set('_error', why)
    return out
  }

  let rig = live2dRigs.get(ctx.nodeId)
  if (!rig) {
    rig = {
      source: '',
      size: '',
      gen: 0,
      loading: false,
      error: '',
      name: '',
      view: null,
      texture: null,
      expression: null,
      face: new Map(),
      motionNote: '',
      viewFailed: false,
    }
    live2dRigs.set(ctx.nodeId, rig)
  }
  const width = Math.round(clamp(ctx.num('width', 1280) || 1280, 128, 4096))
  const height = Math.round(clamp(ctx.num('height', 720) || 720, 128, 4096))
  const size = `${width}x${height}`
  // One canvas per node, made again when its size changes (the model loads into the new one). A
  // canvas that couldn't be made isn't tried again until the size changes.
  if (size !== rig.size || (!rig.view && source && !rig.viewFailed)) {
    releaseView(rig)
    rig.size = size
    rig.source = ''
    rig.viewFailed = false
    try {
      rig.view = new rt.Live2DView(width, height)
    } catch (e) {
      rig.viewFailed = true
      rig.error = e instanceof Error ? e.message : String(e)
    }
  }
  if (rig.view && source !== rig.source) {
    rig.source = source
    rig.name = ''
    rig.error = ''
    if (source) void load(rig, rig.view, source)
    else releaseView(rig)
  }
  const view = rig.view

  let expressionNote = ''
  if (view?.ready) {
    const info = view.info
    // A tracked face, eased; let go of at once when it's lost (the model's own motion shows again).
    const shapes = ctx.inputs.get('blendshapes')
    const shapeMap =
      shapes && typeof shapes === 'object' && Object.keys(shapes).length
        ? (shapes as Record<string, number>)
        : null
    const rotIn = ctx.inputs.get('headRotation')
    const rot = rotIn && typeof rotIn === 'object' ? (rotIn as HeadRotation) : null
    const mirror = ctx.bool('mirror', true)
    const goal = {
      ...faceParams(shapeMap, rot, mirror),
      ...armParams(ctx.inputs.get('pose'), mirror, parameterSet(info), rig.face),
    }
    const dt = Math.min(0.1, Math.max(0, ctx.deltaTime))
    const smoothing = ctx.num('smoothing', 0.5)
    for (const id of rig.face.keys()) if (!(id in goal)) rig.face.delete(id)
    const values: Array<[string, number]> = []
    for (const [id, v] of Object.entries(goal)) {
      const prev = rig.face.get(id)
      // An arm drawing switches at once: eased, the one going away would stay shown until it reached 0.
      const next = prev === undefined || ARM_PARTS.has(id) ? v : ease(prev, v, smoothing, dt)
      rig.face.set(id, next)
      values.push([id, next])
    }
    values.push(...paramValues(ctx.inputs.get('params')))

    const want = ctx.str('expression', '').trim()
    const wanted = !!want && ctx.num('amount', 1) >= 0.1 && want.toLowerCase() !== 'neutral'
    const expression = wanted ? matchName(info.expressions, want) : null
    if (expression !== rig.expression) {
      view.setExpression(expression)
      rig.expression = expression
    }
    if (wanted && !expression) expressionNote = `no expression called "${want}"`

    if (ctx.trig('play')) {
      const motion = ctx.str('motion', '').trim()
      const found = findMotion(info.motions, motion)
      if (found && view.play(found.group, found.index)) rig.motionNote = ''
      else if (found) rig.motionNote = `couldn't play "${motion}" (its file didn't load)`
      else rig.motionNote = motion ? `no motion called "${motion}"` : ''
    }

    view.frame(
      dt,
      {
        values,
        mouth: clamp(ctx.num('mouth', 0), 0, 1),
        look: [clamp(ctx.num('lookX', 0), -1, 1), clamp(ctx.num('lookY', 0), -1, 1)],
        blink: ctx.bool('blink', true) && !eyesTracked(shapeMap),
        breath: ctx.bool('breath', true),
        idle: ctx.bool('idle', true),
      },
      {
        zoom: clamp(ctx.num('zoom', 1), 0.05, 20),
        x: clamp(ctx.num('x', 0), -4, 4),
        y: clamp(ctx.num('y', 0), -4, 4),
      }
    )
    const renderer = getThreeShaderRenderer()
    if (rig.texture) renderer.updateTexture(rig.texture, view.canvas)
    else rig.texture = renderer.createTexture(view.canvas)

    out.set('texture', rig.texture)
    out.set('ready', true)
    out.set('expressions', info.expressions)
    out.set('motions', motionNames(info.motions))
    out.set('parameters', info.parameters)
  }

  const info = view?.ready ? view.info : null
  const status = rig.error
    ? `Couldn't load it: ${rig.error}`
    : rig.loading
      ? 'Loading…'
      : info
        ? [
            `${rig.name}: ${info.motions.reduce((n, g) => n + g.count, 0)} motions, ${info.expressions.length} expressions`,
            info.warnings.length
              ? `${info.warnings.length} files missing (${info.warnings[0]})`
              : '',
            expressionNote,
            rig.motionNote,
          ]
            .filter(Boolean)
            .join('; ')
        : ''
  out.set('status', status)
  if (rig.error) out.set('_error', status)
  return out
}

export default defineNode({ ...declaration, executor })
