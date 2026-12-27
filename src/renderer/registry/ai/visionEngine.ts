import type { ControlDefinition } from '@/stores/nodes'

/** Caption Image and Vision-Language-Action: their model in the tab, or an AI Endpoint (7.9). */
export const VISION_ENGINE_CONTROL: ControlDefinition = {
  id: 'engine',
  type: 'select',
  label: 'Engine',
  default: 'local',
  description:
    'On this device runs a small model in the tab. Your endpoint sends the picture to an AI Endpoint connection (a vision model on Ollama or llama-server, such as Janus-Pro 7B, Gemma 4 or Qwen 3.5): one request at a time, each frame interval or trigger',
  props: { options: [{ value: 'local', label: 'On this device' }, { value: 'endpoint', label: 'Your endpoint' }] },
}
