import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { aiInference } from '@/services/ai/AIInference'
import { reportModelNeed, clearModelNeed } from '@/services/ai/modelNeeds'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import type * as THREE from 'three'
import { press, takePress } from '@/engine/nodePresses'

/**
 * Text to Image (parity 7.1, with M1's Janus-Pro): a prompt becomes a 384×384 picture, made in the
 * AI worker on your GPU. Generate starts one; the last picture stays on the output while the next is
 * made, and Done pulses when it's ready. The texture is the node's own, freed on Stop and delete.
 */
interface ImageState {
  canvas: HTMLCanvasElement
  texture: THREE.Texture | null
  pressed: boolean
  busy: boolean
  /** Bumped on dispose, so a picture finishing after Stop is dropped. */
  gen: number
  error: string
  ready: boolean
  prompt: string
  /** 0–1 through the picture being made. */
  progress: number
}

export const imageStates = defineNodeState<ImageState>({
  label: 'text-to-image',
  dispose: (st) => {
    st.gen++
    st.texture?.dispose()
    st.texture = null
    st.canvas.width = st.canvas.height = 0
  },
})

const definition: NodeDefinition = {
  id: 'text-to-image',
  name: 'Text to Image',
  version: '1.0.0',
  category: 'ai',
  description: 'A picture from a prompt, made on your GPU (Janus-Pro)',
  icon: 'image-plus',
  platforms: ['web', 'electron'],
  requires: ['webgpu'],
  inputs: [
    { id: 'prompt', type: 'string', label: 'Prompt' },
    { id: 'trigger', type: 'trigger', label: 'Generate' },
  ],
  outputs: [
    { id: 'texture', type: 'texture', label: 'Image' },
    { id: 'generating', type: 'boolean', label: 'Generating' },
    { id: 'progress', type: 'number', label: 'Progress', description: '0 to 1 through the picture being made' },
    { id: 'done', type: 'trigger', label: 'Done' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'prompt', type: 'text', label: 'Prompt', default: 'a lighthouse on a cliff at dusk, oil painting', props: { multiline: true, wrap: true } },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'generate', label: 'Generate' }] },
      { widgets: [{ type: 'text', bind: 'prompt', label: 'Prompt' }] },
      { widgets: [{ type: 'select', bind: 'model', label: 'Model' }] },
      { widgets: [{ type: 'readout', bind: 'progress', source: 'output', label: 'Progress' }] },
      { widgets: [{ type: 'readout', bind: 'error', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['text to image', 'image generation', 'janus', 'janus-pro', 'generate', 'ai art', 'diffusion', 'picture', 'ai'],
  info: {
    overview:
      'Makes a picture from a prompt with Janus-Pro 1B (DeepSeek), on your GPU: press Generate and the image appears on the output, 384 by 384 pixels (about half a minute on an Apple M1), with Progress counting up as it draws. Each press gives a new picture for the same prompt. The model downloads once (about 2.4 GB) through the AI Model Manager and is cached. Janus-Pro 7B is not offered: it has no in-browser build and would not fit a tab. Its weights are under the DeepSeek Model License (commercial use allowed, with use restrictions).',
    tips: [
      'Wire an LLM (or LLM → JSON) into the Prompt to have a model write prompts for you.',
      'Feed the Image into Image FX, LUT FX or a Feedback loop, or onto a 3D material.',
      'Short, concrete prompts work best: a subject, a setting and a style ("…, watercolour").',
    ],
    pairsWith: ['llm', 'image-fx-lut', 'main-output', 'material-3d', 'speech-recognition'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const st = imageStates.getOrCreate(ctx.nodeId, () => ({ canvas: document.createElement('canvas'), texture: null, pressed: false, busy: false, gen: 0, error: '', ready: false, prompt: '', progress: 0 }))
  const outputs = new Map<string, unknown>()
  const model = (ctx.controls.get('model') as string) || aiInference.getDefaultModel('text-to-image')
  const done = st.ready
  st.ready = false
  const emit = (error: string) => {
    outputs.set('texture', st.texture)
    if (st.texture) outputs.set('_display', st.canvas)
    outputs.set('generating', st.busy)
    outputs.set('progress', st.progress)
    outputs.set('done', done)
    outputs.set('error', error)
    outputs.set('_error', error || null)
    return outputs
  }

  const pressed = Boolean(ctx.inputs.get('trigger'))
  const rising = (pressed && !st.pressed) || takePress(ctx.nodeId, 'trigger')
  st.pressed = pressed

  if (!aiInference.isModelLoaded('text-to-image', model)) {
    reportModelNeed(ctx.nodeId, 'text-to-image', model)
    const downloading = aiInference.getModelInfo('text-to-image', model)?.state === 'loading'
    return emit(downloading ? '' : 'Model not loaded. Open AI Model Manager to load.')
  }
  clearModelNeed(ctx.nodeId)

  if (rising && !st.busy) {
    const prompt = ctx.str('prompt', '').trim()
    if (!prompt) {
      st.error = 'Give a prompt'
    } else {
      st.busy = true
      st.error = ''
      st.prompt = prompt
      st.progress = 0
      const gen = st.gen
      aiInference
        .generateImage(prompt, model, (p) => {
          if (gen === st.gen) st.progress = Math.min(1, p / 100)
        })
        .then((img) => {
          if (gen !== st.gen) return
          st.canvas.width = img.width
          st.canvas.height = img.height
          st.canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0)
          const renderer = getThreeShaderRenderer()
          if (st.texture) renderer.updateTexture(st.texture, st.canvas)
          else st.texture = renderer.createTexture(st.canvas)
          st.ready = true
          st.progress = 1
        })
        .catch((e) => {
          if (gen === st.gen) st.error = e instanceof Error ? e.message : String(e)
        })
        .finally(() => {
          if (gen === st.gen) st.busy = false
        })
    }
  }
  return emit(st.error)
}

export default defineNode({
  definition,
  executor,
  models: [{ task: 'text-to-image' }],
  actions: { generate: (nodeId) => press(nodeId, 'trigger') },
})
