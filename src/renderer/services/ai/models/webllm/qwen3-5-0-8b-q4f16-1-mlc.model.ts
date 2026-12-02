import { defineModel } from '../../defineModel'

// In @mlc-ai/web-llm 0.2.89's prebuilt list; the size is its VRAM need.
export default defineModel({
  id: 'Qwen3.5-0.8B-q4f16_1-MLC',
  name: 'Qwen 3.5 0.8B',
  family: 'webllm',
  task: 'text-generation',
  size: '~1.6 GB',
  license: 'apache-2.0',
  load: { promptFormat: 'chat' },
})
