import { defineModel } from '../../defineModel'

// Qwen 3.5 reads images natively (there is no separate "VL" model). q4f16 parts: decoder 438 MB, embed
// 147 MB, vision encoder 62 MB (the repo listing, 2026-12-02); q4 on CPU (718 MB).
export default defineModel({
  id: 'onnx-community/Qwen3.5-0.8B-ONNX',
  name: 'Qwen 3.5 0.8B (sees images)',
  family: 'transformers',
  task: 'image-text-to-text',
  size: '~650 MB',
  sizeMB: 647,
  sizeSource: 'vendor',
  license: 'apache-2.0',
  ladder: [
    { device: 'webgpu', dtype: 'q4f16' },
    { device: 'webgpu', dtype: 'q4' },
    { device: 'wasm', dtype: 'q4' },
  ],
})
