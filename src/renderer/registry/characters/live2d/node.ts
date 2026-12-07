import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { lazyModule } from '@/engine/lazyModule'
import { press } from '@/engine/nodePresses'
import { assetStorageManager } from '@/services/assets/AssetStorage'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import type * as THREE from 'three'
import { ease } from '../avatar-face/logic'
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
} from './drive'
import { filesFromUrl, filesFromZip, isZip, type ModelFiles } from './files'
import type { Live2DView } from './runtime'
import { loadCore } from './core'

/**
 * Live2D (installations plan, 1.14.0): a Cubism model, the 2D characters VTubers use, drawn into
 * its own WebGL canvas and handed on as a texture. Face Mesh moves its head, eyes, brows and mouth;
 * Lip Sync's Open its mouth; Speech Actions its expressions and motions. The model is the person's
 * own: a .zip of the folder Cubism exports, or the URL of its .model3.json. Live2D's Web Framework
 * and Cubism Core load with the first Live2D node (`runtime.ts`).
 */

// Core first: the Framework reads Core's constants as its modules load.
const runtime = lazyModule('the Live2D renderer', async () => {
  await loadCore()
  const m = await import('./runtime')
  await m.startLive2D()
  return m
})

/** Load Cubism Core, the Framework and the renderer (the first Live2D node does it by itself). */
export const loadLive2D = () => runtime.load()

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

const definition: NodeDefinition = {
  id: 'live2d',
  name: 'Live2D',
  version: '1.0.0',
  category: 'characters',
  description:
    'A Live2D character (the 2D models VTubers use), moved by your face, voice and words',
  icon: 'smile',
  platforms: ['web', 'electron'],
  inputs: [
    {
      id: 'url',
      type: 'string',
      label: 'URL',
      description:
        'A .model3.json (its files beside it) or a .zip; overrides the file and the URL control',
    },
    {
      id: 'expression',
      type: 'string',
      label: 'Expression',
      description:
        'One of its expressions, by name (the Expressions output lists them); empty or neutral clears it',
    },
    {
      id: 'amount',
      type: 'number',
      label: 'Amount',
      description: 'Below 0.1 the expression is cleared (Speech Actions sends one with each mood)',
    },
    {
      id: 'motion',
      type: 'string',
      label: 'Motion',
      description: 'A motion, or a group to play any of (the Motions output lists them)',
    },
    { id: 'play', type: 'trigger', label: 'Play', description: 'Plays Motion once' },
    { id: 'mouth', type: 'number', label: 'Mouth', description: "How open, 0–1: Lip Sync's Open" },
    {
      id: 'lookX',
      type: 'number',
      label: 'Look X',
      description: 'Where it looks, −1 (left) to 1 (right)',
    },
    { id: 'lookY', type: 'number', label: 'Look Y', description: '−1 (down) to 1 (up)' },
    { id: 'headRotation', type: 'data', label: 'Head Rotation', description: 'From Face Mesh' },
    {
      id: 'blendshapes',
      type: 'data',
      label: 'Blendshapes',
      description: 'From Face Mesh: eyes, brows and mouth',
    },
    {
      id: 'pose',
      type: 'data',
      label: 'Pose',
      description:
        "From Pose's World Landmarks: moves the arms of models whose arms LATCH knows (Live2D's Natori); for others, set their own arm parameters with Params",
    },
    {
      id: 'params',
      type: 'data',
      label: 'Params',
      description:
        'Any of its parameters by id, e.g. { "ParamCheek": 1 } (the Parameters output lists them)',
    },
  ],
  outputs: [
    {
      id: 'texture',
      type: 'texture',
      label: 'Texture',
      description: 'The character on a transparent background',
    },
    { id: 'ready', type: 'boolean', label: 'Ready' },
    {
      id: 'status',
      type: 'string',
      label: 'Status',
      description: 'Its name and what it has, Loading…, or what went wrong',
    },
    {
      id: 'expressions',
      type: 'array',
      label: 'Expressions',
      description: 'Its expressions, by name: for Speech Actions',
    },
    {
      id: 'motions',
      type: 'array',
      label: 'Motions',
      description: 'Its motions, by name: for Speech Actions',
    },
    {
      id: 'parameters',
      type: 'array',
      label: 'Parameters',
      description: 'Its parameter ids, for Params',
    },
  ],
  controls: [
    {
      id: 'file',
      type: 'asset-picker',
      label: 'File',
      default: null,
      description: 'A .zip of the model folder Cubism exports (with its .model3.json)',
      props: { assetType: 'all' },
    },
    {
      id: 'url',
      type: 'text',
      label: 'or URL',
      default: '',
      description: 'A model on the web: its .model3.json, or a .zip',
      props: { placeholder: 'https://…/name.model3.json' },
    },
    {
      id: 'expression',
      type: 'text',
      label: 'Expression',
      default: '',
      props: { placeholder: 'from Expressions' },
    },
    {
      id: 'amount',
      type: 'slider',
      label: 'Amount',
      default: 1,
      props: { min: 0, max: 1, step: 0.01 },
    },
    {
      id: 'motion',
      type: 'text',
      label: 'Motion',
      default: '',
      props: { placeholder: 'from Motions' },
    },
    {
      id: 'idle',
      type: 'toggle',
      label: 'Idle Motion',
      default: true,
      description: 'Plays its Idle motions when nothing else is playing',
    },
    {
      id: 'blink',
      type: 'toggle',
      label: 'Blink',
      default: true,
      description: 'Blinks by itself (off while Blendshapes move the eyes)',
    },
    { id: 'breath', type: 'toggle', label: 'Breathe', default: true },
    {
      id: 'mirror',
      type: 'toggle',
      label: 'Mirror',
      default: true,
      description: 'Move like your reflection: turn off if it turns and winks the other way',
    },
    {
      id: 'smoothing',
      type: 'slider',
      label: 'Smoothing',
      default: 0.5,
      props: { min: 0, max: 0.95, step: 0.05 },
    },
    {
      id: 'zoom',
      type: 'slider',
      label: 'Zoom',
      default: 1,
      props: { min: 0.25, max: 4, step: 0.05 },
    },
    {
      id: 'x',
      type: 'slider',
      label: 'X',
      default: 0,
      description:
        'Moves it sideways (1 is half the frame at Zoom 1); Zoom keeps the same part in the middle',
      props: { min: -1, max: 1, step: 0.01 },
    },
    {
      id: 'y',
      type: 'slider',
      label: 'Y',
      default: 0,
      description: 'Moves it up and down: about −0.7 frames the face of a full-length model',
      props: { min: -1, max: 1, step: 0.01 },
    },
    // As LATCH's generators: Blend and the effects draw at their first input's size, and a square
    // character laid over a 16:9 background would be stretched to fit it.
    {
      id: 'width',
      type: 'number',
      label: 'Width (px)',
      default: 1280,
      description: 'Match the background it goes over',
      props: { min: 128, max: 4096, step: 1 },
    },
    {
      id: 'height',
      type: 'number',
      label: 'Height (px)',
      default: 720,
      props: { min: 128, max: 4096, step: 1 },
    },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'asset', bind: 'file', label: 'File', props: { assetType: 'all' } }] },
      { widgets: [{ type: 'text', bind: 'url', label: 'or URL' }] },
      {
        widgets: [
          { type: 'text', bind: 'expression', label: 'Expression' },
          { type: 'slider', bind: 'amount', label: 'Amount' },
        ],
      },
      {
        widgets: [
          { type: 'text', bind: 'motion', label: 'Motion' },
          { type: 'button', bind: 'play', label: 'Play' },
        ],
      },
      { widgets: [{ type: 'slider', bind: 'zoom', label: 'Zoom' }] },
      {
        widgets: [
          { type: 'slider', bind: 'x', label: 'X' },
          { type: 'slider', bind: 'y', label: 'Y' },
        ],
      },
      {
        widgets: [
          { type: 'toggle', bind: 'idle', label: 'Idle' },
          { type: 'toggle', bind: 'blink', label: 'Blink' },
          { type: 'toggle', bind: 'breath', label: 'Breathe' },
          { type: 'toggle', bind: 'mirror', label: 'Mirror' },
        ],
      },
      { surfaces: ['panel'], widgets: [{ type: 'slider', bind: 'smoothing', label: 'Smoothing' }] },
      { surfaces: ['panel'], inline: true, widgets: [{ type: 'number', bind: 'width', label: 'Width (px)' }, { type: 'number', bind: 'height', label: 'Height (px)' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: [
    'live2d',
    'cubism',
    'vtuber',
    'avatar',
    'character',
    '2d',
    'puppet',
    'face tracking',
    'lip sync',
    'expressions',
    'anime',
    'moc3',
  ],
  info: {
    overview:
      "Draws a Live2D Cubism character, the 2D models most VTubers use, as a texture with a transparent background: wire Texture into Main Output, or a Blend over a background. It breathes, blinks and plays its Idle motions by itself. Wire Face Mesh's Head Rotation and Blendshapes and it turns, blinks, raises its brows and talks with your face, and Pose's World Landmarks into Pose to move its arms (on models whose arms LATCH knows, such as Live2D's Natori); Lip Sync's Open moves its mouth with a voice; Speech Actions picks its expressions and motions from what a character says. Load a model as a .zip of the folder Cubism exports for the web, or by the URL of its .model3.json.",
    tips: [
      "Live2D's free sample models (Hiyori, Mao, Natori and others) come with the Cubism SDK for Web; their licence is Live2D's Free Material License, so check it before using one in public. The Live2D examples load Natori from Live2D's GitHub.",
      'Wire Expressions and Motions into Speech Actions, so a language model uses only what this character can do.',
      'Params moves anything the model has, by the ids the Parameters output lists: { "ParamCheek": 1 } blushes on most models.',
      "Models made from Live2D's template share parameter ids (ParamAngleX, ParamEyeLOpen, ParamMouthOpenY…), which is how tracking finds them; a model with its own ids moves only through Params.",
      'It draws at Width × Height (1280 × 720, as the generators) into its own WebGL canvas: give it the size of the background it goes over, or it is stretched to fit, and lower both on a slow machine.',
      "A 2D character's arms move only across the picture, and only as far as they're drawn: Natori's swing about 45° out and fold in to his chest. Arms reaching toward the camera draw swung in front of him, and a hand raised above your shoulder shows a raised hand he's drawn with.",
    ],
    pairsWith: ['mediapipe-face', 'lip-sync', 'speech-actions', 'blend', 'main-output', 'webcam'],
  },
}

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

  const rt = runtime.get()
  if (!rt) {
    const why = runtime.error()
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

export default defineNode({
  definition,
  executor,
  actions: {
    play: (nodeId) => press(nodeId, 'play'),
  },
})
