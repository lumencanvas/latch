import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { probeTexture } from '../../shared/visual/probe'
import { analyzePixels, type ImageStats } from './analyze-image/logic'
import declaration from '@/registry/visual/analyze-image/node'

/** The source shrunk to 64 × 64, each cell the average of 16 samples in its patch. */
export const SIZE = 64
export const DOWNSAMPLE = `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 cell = 1.0 / iResolution.xy;
  vec2 base = floor(fragCoord) * cell;
  vec4 acc = vec4(0.0);
  for (int j = 0; j < 4; j++)
    for (int i = 0; i < 4; i++)
      acc += texture2D(iChannel0, base + (vec2(float(i), float(j)) + 0.5) * cell * 0.25);
  fragColor = acc / 16.0;
}`

/** The last summary, held until the next read-back finishes. */
export const analyzeState = defineNodeState<ImageStats>({ label: 'analyze-image' })

const executor = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  const { data, hasSource, error } = probeTexture(ctx, SIZE, SIZE, DOWNSAMPLE)
  if (data) analyzeState.set(ctx.nodeId, analyzePixels(data, SIZE, SIZE))
  const stats = hasSource ? analyzeState.get(ctx.nodeId) : undefined
  outputs.set('color', stats?.color ?? [0, 0, 0])
  outputs.set('brightness', stats?.brightness ?? 0)
  outputs.set('brightestX', stats?.brightestX ?? 0.5)
  outputs.set('brightestY', stats?.brightestY ?? 0.5)
  outputs.set('_error', error ?? null)
  return outputs
}

export default defineNode({ ...declaration, executor })
