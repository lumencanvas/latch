import { defineModel } from '../../defineModel'

// Qwen 3.5 reads images natively (there is no separate "VL" model). The -OPT export, on the GPU, as
// hackbuild's vision 0.3.0 runs it (it answered in 1.2 s after a 22.9 s load on an Apple M1, measured
// 2026-12-02). q4f16: decoder 416, embed 140, vision 59 MiB. Pictures are resized to 768 px on the
// long side first (ai.worker): it counts image tokens by area.
export default defineModel({
  id: 'onnx-community/Qwen3.5-0.8B-ONNX-OPT',
  name: 'Qwen 3.5 0.8B (GPU, reads text)',
  family: 'transformers',
  task: 'image-text-to-text',
  size: '~620 MB',
  sizeMB: 616,
  sizeSource: 'vendor',
  license: 'apache-2.0',
  ladder: [
    { device: 'webgpu', dtype: 'q4f16' },
    { device: 'webgpu', dtype: 'q4' },
  ],
})
