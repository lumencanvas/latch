/**
 * Loading Janus-Pro fetched `language_model_quantized.onnx` (1.24 GB) besides the q4f16 language
 * model it runs: transformers.js listed its files by session key (`model`), not by the file name the
 * precisions are given for. Checked against transformers.js's own file list.
 */
import { describe, it, expect } from 'vitest'
import { resolve } from 'node:path'
import { withSessionKeys } from '@/services/ai/sessionKeys'
import janus from '@/services/ai/models/transformers/onnx-community-janus-pro-1b-onnx.model'

const JANUS = 'onnx-community/Janus-Pro-1B-ONNX'
/** The parts of Janus-Pro's config.json the file list reads (its type and its language model). */
const JANUS_CONFIG = {
  model_type: 'multi_modality',
  architectures: ['MultiModalityCausalLM'],
  language_config: { model_type: 'llama', hidden_size: 2048, num_hidden_layers: 24, num_attention_heads: 16, num_key_value_heads: 16 },
}
const rung = janus.ladder![0] as { dtype: Record<string, string> }
/** Janus-Pro's graphs: on the GPU except its input embeddings (as the worker places them). */
const device = { prepare_inputs_embeds: 'wasm', language_model: 'webgpu', lm_head: 'webgpu', gen_head: 'webgpu', gen_img_embeds: 'webgpu', image_decode: 'webgpu' }

// The browser build, as the app bundles it (the Node build needs sharp, stubbed in LATCH); by path,
// since the package doesn't export it.
const WEB_BUILD = resolve(__dirname, '../../../../node_modules/@huggingface/transformers/dist/transformers.web.js')
const files = async (dtype: unknown, dev: unknown): Promise<string[]> =>
  (await import(/* @vite-ignore */ WEB_BUILD)).ModelRegistry.get_model_files(JANUS, { config: JANUS_CONFIG as never, dtype: dtype as never, device: dev as never })

describe('withSessionKeys', () => {
  // The default device decides which wrong file: in a browser `wasm`, so the 8-bit
  // language_model_quantized.onnx; under Node `cpu`, so the fp32 language_model.onnx.
  const languageModels = (listed: string[]) => listed.filter((f) => f.startsWith('onnx/language_model'))

  it('without it, transformers.js lists a language model Janus-Pro never loads', async () => {
    const listed = languageModels(await files(rung.dtype, device))
    expect(listed).toHaveLength(1)
    expect(listed).not.toContain('onnx/language_model_q4f16.onnx')
  })

  it('with it, the list is the files the model loads', async () => {
    const listed = await files(withSessionKeys(rung.dtype), withSessionKeys(device))
    expect(languageModels(listed)).toEqual(['onnx/language_model_q4f16.onnx'])
    expect(listed).toEqual(expect.arrayContaining([
      'onnx/prepare_inputs_embeds_q4.onnx', 'onnx/lm_head_fp16.onnx', 'onnx/gen_head_fp16.onnx', 'onnx/gen_img_embeds_fp16.onnx', 'onnx/image_decode.onnx',
    ]))
  })

  it('leaves a single precision, a device name and other maps alone', () => {
    expect(withSessionKeys('q4')).toBe('q4')
    expect(withSessionKeys('webgpu')).toBe('webgpu')
    expect(withSessionKeys(undefined)).toBeUndefined()
    expect(withSessionKeys({ decoder_model_merged: 'q4' })).toEqual({ decoder_model_merged: 'q4' })
    expect(withSessionKeys({ encoder_model: 'fp32', decoder_model_merged: 'q4' })).toEqual({ encoder_model: 'fp32', decoder_model_merged: 'q4', model: 'fp32' })
    expect(withSessionKeys({ language_model: 'q4f16', model: 'q8' })).toEqual({ language_model: 'q4f16', model: 'q8' })
  })
})
