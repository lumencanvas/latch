import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { aiInference } from '@/services/ai/AIInference'
import { reportModelNeed, clearModelNeed } from '@/services/ai/modelNeeds'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import type * as THREE from 'three'
import { takePress } from '@/engine/nodePresses'
import declaration from '@/registry/ai/text-to-image/node'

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

export default defineNode({ ...declaration, executor })
