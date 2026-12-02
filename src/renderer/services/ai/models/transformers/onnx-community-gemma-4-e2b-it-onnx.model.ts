import { defineModel } from '../../defineModel'

// Gemma 4 E2B (text, images, audio). GPU only, q4f16 then q4, as hackbuild's vision records run it
// ("sees most, heavy"). q4f16 parts without the audio encoder: about 3.2 GB (the repo listing).
export default defineModel({
  id: 'onnx-community/gemma-4-E2B-it-ONNX',
  name: 'Gemma 4 E2B (GPU, sees most)',
  family: 'transformers',
  task: 'image-text-to-text',
  size: '~3.2 GB',
  sizeMB: 3210,
  sizeSource: 'vendor',
  license: 'apache-2.0',
  ladder: [
    { device: 'webgpu', dtype: 'q4f16' },
    { device: 'webgpu', dtype: 'q4' },
  ],
})
