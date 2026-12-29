import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  loaded: true,
  gen: vi.fn(async (_p: string, _m?: string, onProgress?: (p: number) => void) => {
    onProgress?.(50)
    h.midProgress = h.read?.() ?? -1
    return { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(200) }
  }),
  midProgress: -1,
  read: null as null | (() => number),
  textures: [] as Array<{ dispose: ReturnType<typeof vi.fn> }>,
  updates: 0,
}))
vi.mock('@/services/ai/AIInference', () => ({
  aiInference: {
    isModelLoaded: () => h.loaded,
    getModelInfo: () => ({ state: 'idle' }),
    getDefaultModel: () => 'onnx-community/Janus-Pro-1B-ONNX',
    generateImage: h.gen,
  },
}))
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({
  getThreeShaderRenderer: () => ({
    createTexture: () => {
      const t = { dispose: vi.fn() }
      h.textures.push(t)
      return t
    },
    updateTexture: () => void h.updates++,
  }),
}))

import spec, { imageStates } from '@latch/engine-ts/nodes/ai/text-to-image'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

const settle = () => new Promise((r) => setTimeout(r, 0))
if (typeof globalThis.ImageData === 'undefined') {
  ;(globalThis as { ImageData?: unknown }).ImageData = class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} }
}

beforeEach(() => {
  resetNodeState()
  h.loaded = true
  h.gen.mockClear()
  h.textures = []
  h.updates = 0
})

describe('Text to Image', () => {
  it('makes a picture on Generate, pulses Done once, and reuses its texture for the next', async () => {
    const controls = { prompt: 'a red fox' }
    let out = await runNode(spec, { nodeId: 't1', inputs: { trigger: true }, controls })
    expect(h.gen).toHaveBeenCalledWith('a red fox', 'onnx-community/Janus-Pro-1B-ONNX', expect.any(Function))
    expect(out.get('generating')).toBe(true)
    await settle()
    out = await runNode(spec, { nodeId: 't1', inputs: {}, controls })
    expect(out.get('texture')).toBe(h.textures[0])
    expect(out.get('done')).toBe(true)
    expect(out.get('progress')).toBe(1)
    expect(imageStates.get('t1')?.progress).toBe(1)
    expect((await runNode(spec, { nodeId: 't1', inputs: {}, controls })).get('done')).toBe(false)
    await runNode(spec, { nodeId: 't1', inputs: { trigger: true }, controls: { prompt: 'a blue fox' } })
    await settle()
    expect(h.textures).toHaveLength(1)
    expect(h.updates).toBe(1)
  })

  it('ignores Generate while one is being made, and asks for a prompt', async () => {
    h.gen.mockImplementationOnce(() => new Promise(() => {})) // still being made
    await runNode(spec, { nodeId: 't2', inputs: { trigger: true }, controls: { prompt: 'x' } })
    await runNode(spec, { nodeId: 't2', inputs: {}, controls: { prompt: 'x' } })
    await runNode(spec, { nodeId: 't2', inputs: { trigger: true }, controls: { prompt: 'x' } })
    expect(h.gen).toHaveBeenCalledTimes(1)
    const out = await runNode(spec, { nodeId: 't3', inputs: { trigger: true }, controls: { prompt: '  ' } })
    expect(out.get('error')).toBe('Give a prompt')
  })

  it('asks for the model when it is not loaded, and frees its texture on Stop (dropping a late picture)', async () => {
    h.loaded = false
    const out = await runNode(spec, { nodeId: 't4', inputs: { trigger: true }, controls: { prompt: 'x' } })
    expect(out.get('error')).toMatch(/Model not loaded/)
    expect(h.gen).not.toHaveBeenCalled()
    h.loaded = true
    await runNode(spec, { nodeId: 't5', inputs: { trigger: true }, controls: { prompt: 'x' } })
    await settle()
    const tex = h.textures[0]
    await runNode(spec, { nodeId: 't5', inputs: { trigger: true }, controls: { prompt: 'y' } })
    imageStates.delete('t5') // Stop
    expect(tex.dispose).toHaveBeenCalled()
    await settle()
    expect(h.updates).toBe(0) // the picture that finished after Stop was dropped
  })

  it('counts Progress up while the picture is made', async () => {
    h.read = () => imageStates.get('t6')!.progress
    await runNode(spec, { nodeId: 't6', inputs: { trigger: true }, controls: { prompt: 'x' } })
    await settle()
    expect(h.midProgress).toBe(0.5)
  })
})
