import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { ENDPOINT_CONTROL } from '../llm/node'
import { VISION_ENGINE_CONTROL } from '@/registry/ai/visionEngine'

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

export default defineNode({ definition, models: [{ task: 'image-to-text', when: { engine: 'local' } }] })
