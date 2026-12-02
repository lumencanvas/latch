import { defineModel } from '../../defineModel'

// In @mlc-ai/web-llm 0.2.89's prebuilt list; the size is its VRAM need.
export default defineModel({
  id: 'gemma-4-E2B-it-q4f16_1-MLC',
  name: 'Gemma 4 E2B',
  family: 'webllm',
  task: 'text-generation',
  size: '~3.4 GB',
  license: 'apache-2.0',
  load: { promptFormat: 'chat' },
})
