import { defineModel } from '../../defineModel'

// Moonshine Tiny: English speech to text made for live use (no timestamps). Precisions as hackbuild's
// transcribe records them: an fp32 encoder with a q4 decoder on WebGPU (31 + 45 MB), q8 on CPU (8 + 20 MB).
export default defineModel({
  id: 'onnx-community/moonshine-tiny-ONNX',
  name: 'Moonshine Tiny · English, quick',
  family: 'transformers',
  task: 'automatic-speech-recognition',
  size: '~76 MB',
  sizeMB: 76,
  sizeSource: 'vendor',
  license: 'mit',
  ladder: [
    { device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } },
    { device: 'wasm', dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' } },
  ],
})
