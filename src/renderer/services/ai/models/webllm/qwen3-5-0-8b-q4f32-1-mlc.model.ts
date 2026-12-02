import { defineModel } from '../../defineModel'

// q4f32, not q4f16: on an Apple M1 with web-llm 0.2.89 the q4f16 build answered nonsense and q4f32 a
// plain sentence (hackbuild's models 0.2.5 record, measured 2026-12-02). Weak at this size; the 2B
// answers well. The size is its VRAM need.
export default defineModel({
  id: 'Qwen3.5-0.8B-q4f32_1-MLC',
  name: 'Qwen 3.5 0.8B',
  family: 'webllm',
  task: 'text-generation',
  size: '~1.9 GB',
  license: 'apache-2.0',
  load: { promptFormat: 'chat' },
})
