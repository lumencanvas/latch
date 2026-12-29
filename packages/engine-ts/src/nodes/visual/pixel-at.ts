import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import type { UniformDefinition } from '@/services/visual/ShaderPresets'
import { probeTexture } from '../../shared/visual/probe'
import declaration from '@/registry/visual/pixel-at/node'

/** One pixel of the source, at (u_x, u_y), into a 1 × 1 target. */
export const PICK = `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  fragColor = texture2D(iChannel0, vec2(u_x, u_y));
}`
export const PICK_UNIFORMS: UniformDefinition[] = [
  { name: 'u_x', type: 'float', label: 'X', default: 0.5, hidden: true },
  { name: 'u_y', type: 'float', label: 'Y', default: 0.5, hidden: true },
]

/** The last colour read, held until the next read-back finishes. */
export const pixelAtState = defineNodeState<[number, number, number, number]>({ label: 'pixel-at' })

const executor = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  const x = Math.min(1, Math.max(0, ctx.num('x', 0.5)))
  const y = Math.min(1, Math.max(0, ctx.num('y', 0.5)))
  const { data, hasSource, error } = probeTexture(ctx, 1, 1, PICK, PICK_UNIFORMS, [
    { name: 'u_x', type: 'float', value: x },
    { name: 'u_y', type: 'float', value: y },
  ])
  if (data) pixelAtState.set(ctx.nodeId, [data[0] / 255, data[1] / 255, data[2] / 255, data[3] / 255])
  const c = (hasSource && pixelAtState.get(ctx.nodeId)) || [0, 0, 0, 0]
  outputs.set('color', c)
  outputs.set('r', c[0])
  outputs.set('g', c[1])
  outputs.set('b', c[2])
  outputs.set('brightness', 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2])
  outputs.set('_error', error ?? null)
  return outputs
}

export default defineNode({ ...declaration, executor })
