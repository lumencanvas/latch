import { defineModel } from '../../defineModel'

// Janus-Pro 1B (DeepSeek): draws 384×384 pictures (Text to Image) and reads them (Vision-Language,
// Image Captioning). Janus-Pro 7B has no in-browser build (over 4 GB at q4): run it on your own
// endpoint (plan 7.9). Precisions as transformers.js's Janus demo and hackbuild's imagegen/vision 0.3.0
// records run it: q4 input embeddings on the CPU, a q4f16 language model, fp16 heads and an fp32
// image decoder on the GPU; it needs shader-f16. 2304 MiB. On an Apple M1 (hackbuild, measured
// 2026-12-02): a picture in 33.0 s after a 57.2 s load. Weights under the DeepSeek Model License (use
// restrictions; commercial use allowed).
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
  ],
})
