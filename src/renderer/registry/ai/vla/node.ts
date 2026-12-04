import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { aiInference } from '@/services/ai/AIInference'
import { getCached, setCached, triggerFired, runModelInference, imageForInference, isSupportedImageInput } from '../shared'
import { ENDPOINT_CONTROL } from '../llm/node'
import { VISION_ENGINE_CONTROL, askEndpoint, noEndpointMessage, visionEndpoint } from '@/engine/executors/chatEngines'

const definition: NodeDefinition = {
  id: 'vla',
  name: 'Vision-Language-Action',
  version: '1.0.0',
  category: 'ai',
  description: 'Image + instruction → an action/answer, in-browser (SmolVLM)',
  icon: 'bot',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'image', type: 'texture', label: 'Image', description: 'A picture: wire a Webcam, Image Loader or any texture. Read only when the node runs.' },
    { id: 'instruction', type: 'string', label: 'Instruction' },
    { id: 'trigger', type: 'trigger', label: 'Run' },
  ],
  outputs: [
    { id: 'action', type: 'string', label: 'Action' },
    { id: 'loading', type: 'boolean', label: 'Loading' },
    { id: 'progress', type: 'number', label: 'Progress' },
    { id: 'done', type: 'trigger', label: 'Done' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    VISION_ENGINE_CONTROL,
    ENDPOINT_CONTROL,
    {
      id: 'instruction',
      type: 'text',
      label: 'Instruction',
      default: 'What action should be taken next? Answer with one short command.',
    },
    { id: 'maxTokens', type: 'number', label: 'Max Tokens', default: 64, props: { min: 8, max: 256 } },
    { id: 'interval', type: 'number', label: 'Frame Interval', default: 120, props: { min: 1, max: 600 } },
  ],
  tags: ['vla', 'vision language', 'smolvlm', 'multimodal', 'vision', 'endpoint', 'ollama', 'janus', 'ai'],
  info: {
    overview:
      'Runs a vision-language model (SmolVLM) on an image plus a natural-language instruction and outputs the model’s response — an answer or a chosen action. This is the "VLM-as-policy" pattern: the model reasons over what it sees and the instruction, then emits a short action/command in text. Runs entirely in the browser (WebGPU or WASM); load the model from the AI Model Manager (Vision-Language). A true robotics VLA action head is not yet browser-runnable, so a vision-language model stands in. Set Engine to Your endpoint for a bigger vision model on a server you choose (an AI Endpoint connection: Janus-Pro 7B, Gemma 4, Qwen 3.5).',
    tips: [
      'Wire a Webcam (or any picture) into Image and pulse Run; read the Action output.',
      'Phrase the Instruction to constrain the output, e.g. "Reply with exactly one of: left, right, forward, stop."',
      'Wire Action into an LLM, Switch, or expression node to drive behavior; Done pulses when a result lands.',
      'SmolVLM 256M is fastest; 500M is more capable. Raise Frame Interval on live video to limit cost.',
    ],
    pairsWith: ['webcam', 'image-captioning', 'llm', 'text-generation'],
  },
}

export const vlaExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  const imageInput = ctx.inputs.get('image')
  const trigger = ctx.inputs.get('trigger')
  const instruction =
    (ctx.inputs.get('instruction') as string) || (ctx.controls.get('instruction') as string) || ''
  const maxTokens = Math.floor((ctx.controls.get('maxTokens') as number) ?? 64)

  // Cheap type check every frame (for the error/clear paths); the expensive pixel readback
  // happens only on frames that actually start an inference (imageForInference).
  const supported = isSupportedImageInput(imageInput)

  // Run on an explicit trigger or every `interval` frames (VLA is expensive).
  const currentFrame = ctx.frameCount
  const lastFrame = getCached<number>(`${ctx.nodeId}:lastFrame`, 0)
  const interval = (ctx.controls.get('interval') as number) ?? 120
  const intervalElapsed = !lastFrame || (currentFrame - lastFrame) >= interval
  const fired = triggerFired(ctx.nodeId, trigger) // edge-deduped; a held trigger no longer loops
  const { remote, handle } = visionEndpoint(ctx)
  const imageData = imageForInference(ctx, 'image-text-to-text', imageInput, fired || intervalElapsed, fired, remote)
  const shouldRun = !!imageData && (!remote || !!handle)

  const { result, started, state } = runModelInference<string>(ctx, outputs, {
    task: 'image-text-to-text',
    shouldRun,
    notLoadedMessage: 'Model not loaded. Open AI Model Manager → Vision-Language (VLA) → Load.',
    remote,
    infer: (m) =>
      remote && handle
        ? askEndpoint(ctx.nodeId, handle, imageData, instruction, maxTokens)
        : aiInference.visionAction(imageData as ImageData, instruction, { modelId: m, maxNewTokens: maxTokens }),
  })
  if (remote && !handle) outputs.set('error', noEndpointMessage(ctx))
  if (started) setCached(`${ctx.nodeId}:lastFrame`, currentFrame)

  outputs.set('action', result ?? '')
  // A bad/absent image (model loaded) clears the stale action — the original cleared it via
  // emit('', false). Leaving it latched could drive a policy off a frame that no longer exists.
  if (state !== 'not-loaded' && !supported) {
    outputs.set('action', '')
    if (imageInput) {
      outputs.set('error', 'Unsupported image input. Wire a Webcam, Image Loader or another texture.')
    }
  }
  return outputs
}

// The model select comes from the catalog (task image-text-to-text), like every catalog node.
export default defineNode({ definition, executor: vlaExecutor, models: [{ task: 'image-text-to-text', when: { engine: 'local' } }] })
