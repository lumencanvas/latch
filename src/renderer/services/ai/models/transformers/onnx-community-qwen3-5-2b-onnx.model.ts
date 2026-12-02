import { defineModel } from '../../defineModel'

// Qwen 3.5 2B on the GPU: sharper answers than the 0.8B, heavier. q4f16: decoder 1040, embed 280,
// vision 188 MiB (the repo listing; hackbuild's vision 0.3.0 record).
export default defineModel({
  id: 'onnx-community/Qwen3.5-2B-ONNX',
  name: 'Qwen 3.5 2B (GPU, sharper)',
  family: 'transformers',
  task: 'image-text-to-text',
  size: '~1.5 GB',
  sizeMB: 1509,
  sizeSource: 'vendor',
  license: 'apache-2.0',
  ladder: [
    { device: 'webgpu', dtype: 'q4f16' },
    { device: 'webgpu', dtype: 'q4' },
  ],
})
