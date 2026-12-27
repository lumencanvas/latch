import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { press } from '@/engine/nodePresses'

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

export default defineNode({ definition, models: [{ task: 'text-to-image' }], actions: { generate: (nodeId) => press(nodeId, 'trigger') } })
