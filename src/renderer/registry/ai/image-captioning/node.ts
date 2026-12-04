import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { aiInference } from '@/services/ai/AIInference'
import { getCached, setCached, triggerFired, runModelInference, imageForInference, isSupportedImageInput } from '../shared'
import { ENDPOINT_CONTROL } from '../llm/node'
import { VISION_ENGINE_CONTROL, askEndpoint, noEndpointMessage, visionEndpoint } from '@/engine/executors/chatEngines'

const CAPTION_QUESTION = 'Describe this image in one sentence.'

const definition: NodeDefinition = {
  id: 'image-captioning',
  name: 'Caption Image',
  version: '1.0.0',
  category: 'ai',
  description: 'Generate captions for images',
  icon: 'image',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'image', type: 'texture', label: 'Image', description: 'A picture: wire a Webcam, Image Loader or any texture. Read only when the node runs.' },
    { id: 'trigger', type: 'trigger', label: 'Caption' },
  ],
  outputs: [
    { id: 'caption', type: 'string', label: 'Caption' },
    { id: 'loading', type: 'boolean', label: 'Loading' },
    { id: 'progress', type: 'number', label: 'Progress' },
    { id: 'done', type: 'trigger', label: 'Done' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    VISION_ENGINE_CONTROL,
    ENDPOINT_CONTROL,
    { id: 'interval', type: 'number', label: 'Frame Interval', default: 60, props: { min: 1, max: 300 } },
  ],
  tags: ['image captioning', 'caption', 'describe', 'vision', 'smolvlm', 'endpoint', 'ollama', 'janus', 'ai'],
  info: {
    overview: 'Generates a natural language description of an image using a vision-language model. Takes a picture (a Webcam, an image, any texture) and produces a text caption. The frame interval control limits how often captioning runs on video streams. Set Engine to Your endpoint to caption with a bigger vision model on a server you choose (an AI Endpoint connection: Janus-Pro 7B on llama-server, Gemma 4 or Qwen 3.5 on Ollama).',
    tips: [
      'Increase the frame interval when processing live video to reduce CPU and memory usage.',
      'Feed the caption output into Text Generate or Sentiment Analysis for further language processing.',
    ],
    pairsWith: ['webcam', 'image-classification', 'text-generation', 'sentiment-analysis'],
  },
}

// Declares its model need — `defineNode` derives the populated `model` select + the
// standardized loading/progress/done/error outputs (deduped against those already
// declared) from the globally-injected AI catalog resolver.
export const imageCaptioningExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  const imageInput = ctx.inputs.get('image')
  const trigger = ctx.inputs.get('trigger')

  // Cheap type check every frame (for the error/clear paths); the expensive pixel readback
  // happens only on frames that actually start an inference (imageForInference).
  const supported = isSupportedImageInput(imageInput)

  // Run on an explicit trigger or after a frame interval, only with valid image data.
  const currentFrame = ctx.frameCount
  const lastFrame = getCached<number>(`${ctx.nodeId}:lastFrame`, 0)
  const interval = (ctx.controls.get('interval') as number) ?? 120
  const intervalElapsed = !lastFrame || (currentFrame - lastFrame) >= interval
  const fired = triggerFired(ctx.nodeId, trigger) // edge-deduped; a held trigger no longer loops
  const { remote, handle } = visionEndpoint(ctx)
  const imageData = imageForInference(ctx, 'image-to-text', imageInput, fired || intervalElapsed, fired, remote)
  const shouldRun = !!imageData && (!remote || !!handle)

  const { result, started, state } = runModelInference<string>(ctx, outputs, {
    task: 'image-to-text',
    shouldRun,
    remote,
    infer: (modelId) => (remote && handle ? askEndpoint(ctx.nodeId, handle, imageData, CAPTION_QUESTION, 96) : aiInference.captionImage(imageData as ImageData, modelId)),
  })
  if (remote && !handle) outputs.set('error', noEndpointMessage(ctx))
  if (started) setCached(`${ctx.nodeId}:lastFrame`, currentFrame)

  outputs.set('caption', result ?? '')
  // A bad/absent image (once the model is loaded) clears the stale caption — the original
  // cleared caption unconditionally on any `!imageData`. The error only flags a *present*
  // unsupported input; an absent image is not an error ("model not loaded" wins while unloaded).
  if (state !== 'not-loaded' && !supported) {
    outputs.set('caption', '')
    if (imageInput) {
      outputs.set('error', 'Unsupported image input. Wire a Webcam, Image Loader or another texture.')
    }
  }
  return outputs
}

export default defineNode({ definition, executor: imageCaptioningExecutor, models: [{ task: 'image-to-text', when: { engine: 'local' } }] })
