import { defineModel } from '../../defineModel'

// Moonshine Base: English speech to text, more accurate than Tiny (no timestamps). An fp32 encoder
// with a q4 decoder on WebGPU (81 + 73 MB), q8 on CPU (21 + 43 MB), as hackbuild's transcribe records.
export default defineModel({
  id: 'onnx-community/moonshine-base-ONNX',
  name: 'Moonshine Base · English',
  family: 'transformers',
  task: 'automatic-speech-recognition',
  size: '~155 MB',
  sizeMB: 154,
  sizeSource: 'vendor',
  license: 'mit',
  ladder: [
    { device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } },
    { device: 'wasm', dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' } },
  ],
})
