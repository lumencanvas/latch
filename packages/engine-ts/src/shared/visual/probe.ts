/**
 * Reading pixels back from a texture without stalling (node parity plan, 1.2), shared by
 * Analyze Image and Pixel At: render the source into a tiny target (`${id}_probe`, freed with the
 * node by the E0 prefix GC), then read that target asynchronously. Results lag a frame or two.
 */
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import type { ThreeShaderUniform } from '@/services/visual/ThreeShaderRenderer'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import type { UniformDefinition } from '@/services/visual/ShaderPresets'
import { createAsyncReader, type AsyncReader } from '@/services/visual/readback'
import { compileFxMaterial, resolveEffectSource } from './shared'

/** One reader per node; its pixel-pack buffer is freed on Stop and when the node is deleted. */
export const probeState = defineNodeState<{ reader: AsyncReader; w: number; h: number }>({
  label: 'image-probe',
  dispose: (s) => s.reader.dispose(),
})

export interface ProbeResult {
  /** Bytes of a finished read (RGBA, bottom row first), or null if none finished this frame. */
  data: Uint8Array | null
  hasSource: boolean
  error?: string
}

export function probeTexture(
  ctx: ExecutionContext,
  w: number,
  h: number,
  fragmentCode: string,
  uniforms: UniformDefinition[] = [],
  values: ThreeShaderUniform[] = [],
): ProbeResult {
  const renderer = getThreeShaderRenderer()
  const source = resolveEffectSource(ctx.nodeId, renderer, ctx.inputs.get('source'))
  if (!source) {
    return { data: null, hasSource: false, error: ctx.inputs.get('source') ? 'Unsupported source. Connect a texture or video feed.' : undefined }
  }
  const key = `${ctx.nodeId}_probe`
  const material = compileFxMaterial(key, fragmentCode, uniforms)
  if ('error' in material) return { data: null, hasSource: true, error: material.error }

  renderer.render(material, [...values, { name: 'iChannel0', type: 'sampler2D', value: source.tex }], key, w, h)
  const target = renderer.getRenderTarget(key, w, h)
  let state = probeState.get(ctx.nodeId)
  if (!state || state.w !== w || state.h !== h) {
    state?.reader.dispose()
    state = { reader: createAsyncReader(renderer.getWebGLRenderer(), w, h), w, h }
    probeState.set(ctx.nodeId, state)
  }
  const data = state.reader.poll()
  if (target) state.reader.read(target)
  return { data, hasSource: true }
}
