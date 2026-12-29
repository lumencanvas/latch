import { describe, it, expect } from 'vitest'
import { vlaExecutor } from '@latch/engine-ts/nodes/ai/vla'
import vlaSpec from '@latch/engine-ts/nodes/ai/vla'
const vlaNode = vlaSpec.definition
import { AI_MODELS } from '@/services/ai/AIInference'
import type { ExecutionContext } from '@/engine/ExecutionEngine'

/**
 * Vision-Language-Action node (VLM-as-policy via SmolVLM): image + instruction →
 * action text. The model-run path is browser-validated; here we pin the node
 * shape, the catalog entry, and the executor's not-loaded guard.
 */
function ctx(
  inputs: Record<string, unknown> = {},
  controls: Record<string, unknown> = {},
): ExecutionContext {
  return {
    nodeId: 'v',
    inputs: new Map(Object.entries(inputs)),
    controls: new Map(Object.entries(controls)),
    definition: { controls: [] } as unknown as ExecutionContext['definition'],
    deltaTime: 1 / 60,
    totalTime: 0,
    frameCount: 1,
  }
}

describe('vlaNode definition', () => {
  it('takes image + instruction + trigger and outputs action/loading/done', () => {
    expect(vlaNode.inputs.map((i) => i.id)).toEqual(expect.arrayContaining(['image', 'instruction', 'trigger']))
    expect(vlaNode.outputs.map((o) => o.id)).toEqual(expect.arrayContaining(['action', 'loading', 'done']))
  })

  it('offers the catalog SmolVLM models, defaulting to the catalog/Manager choice (256M)', () => {
    const model = vlaNode.controls.find((c) => c.id === 'model')
    const options = (model?.props as { options: Array<{ value: string; label: string }> }).options
    expect(options.length).toBeGreaterThanOrEqual(2)
    // '' = the task default (SmolVLM-256M unless changed in AI Models).
    expect(model?.default).toBe('')
    expect(options[0].label).toMatch(/SmolVLM-256M/)
    expect(options.slice(1).every((o) => /SmolVLM|LFM2-VL|Qwen3\.5|gemma-4|Janus/.test(o.value))).toBe(true)
    expect(options.map((o) => o.value)).toEqual(expect.arrayContaining(['onnx-community/Qwen3.5-0.8B-ONNX-OPT', 'onnx-community/Qwen3.5-2B-ONNX', 'onnx-community/gemma-4-E2B-it-ONNX', 'onnx-community/Janus-Pro-1B-ONNX']))
  })
})

describe('vision-language catalog entry', () => {
  it('registers a SmolVLM model under the image-text-to-text task', () => {
    const m = AI_MODELS.find((x) => x.task === 'image-text-to-text')
    expect(m).toBeTruthy()
    expect(m?.defaultModel).toContain('SmolVLM')
    expect(m?.defaultLicense).toBe('apache-2.0')
    expect(m?.alternateModels.length).toBeGreaterThanOrEqual(1)
  })
})

describe('vlaExecutor', () => {
  it('reports an error and stays idle when the model is not loaded', () => {
    const out = vlaExecutor(ctx({ instruction: 'go' }, { model: 'HuggingFaceTB/SmolVLM-256M-Instruct' })) as Map<
      string,
      unknown
    >
    expect(out.get('loading')).toBe(false)
    expect(out.get('done')).toBe(false)
    expect(out.get('action')).toBe('')
    // Migrated to runModelInference: the soft error is now the public `error` port.
    expect(out.get('error')).toMatch(/not loaded/i)
  })
})
