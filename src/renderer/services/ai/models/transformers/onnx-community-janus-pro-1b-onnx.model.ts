import { defineModel } from '../../defineModel'

// Janus-Pro 1B (DeepSeek): text to a 384×384 image. Janus-Pro 7B has no browser build and wouldn't fit
// a tab. Precisions as transformers.js's Janus demo runs it: on the GPU, q4 input embeddings (on the
// CPU), a q4f16 language model, fp16 heads and an fp32 image decoder, about 2.4 GB (the repo
// listing); without fp16, q4/fp32. Weights under the DeepSeek Model License (use restrictions;
// commercial use allowed).
export default defineModel({
  id: 'onnx-community/Janus-Pro-1B-ONNX',
  name: 'Janus-Pro 1B',
  family: 'transformers',
  task: 'text-to-image',
  size: '~2.4 GB',
  sizeMB: 2411,
  sizeSource: 'vendor',
  license: 'deepseek',
  supportsWebGPU: true,
  ladder: [
    { device: 'webgpu', dtype: { prepare_inputs_embeds: 'q4', language_model: 'q4f16', lm_head: 'fp16', gen_head: 'fp16', gen_img_embeds: 'fp16', image_decode: 'fp32' } },
    { device: 'webgpu', dtype: { prepare_inputs_embeds: 'fp32', language_model: 'q4', lm_head: 'fp32', gen_head: 'fp32', gen_img_embeds: 'fp32', image_decode: 'fp32' } },
  ],
})
