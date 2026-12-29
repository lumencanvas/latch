import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { ENDPOINT_CONTROL } from '../llm/node'
import { VISION_ENGINE_CONTROL } from '@/registry/ai/visionEngine'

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

// The model select comes from the catalog (task image-text-to-text), like every catalog node.
export default defineNode({ definition, models: [{ task: 'image-text-to-text', when: { engine: 'local' } }] })
