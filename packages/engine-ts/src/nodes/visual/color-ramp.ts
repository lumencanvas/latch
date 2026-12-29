import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { PALETTES, clamp01, lerp, sampleStops, type RGB } from '@/utils/colorRamp'
import declaration from '@/registry/visual/color-ramp/node'

// Accept the Color node's [r,g,b,a] array (or a bare [r,g,b]); fall back otherwise.
function toRGB(value: unknown, fallback: RGB): RGB {
  if (Array.isArray(value) && value.length >= 3) {
    return [Number(value[0]) || 0, Number(value[1]) || 0, Number(value[2]) || 0]
  }
  return fallback
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const tIn = ctx.num('t', 0)
  const preset = (ctx.controls.get('preset') as string) ?? 'viridis'
  const reverse = (ctx.controls.get('reverse') as boolean) ?? false

  let t = clamp01(tIn)
  if (reverse) t = 1 - t

  let rgb: RGB
  if (preset === 'custom') {
    const a = toRGB(ctx.inputs.get('colorA'), [0, 0, 0])
    const b = toRGB(ctx.inputs.get('colorB'), [1, 1, 1])
    rgb = [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
  } else {
    rgb = sampleStops(PALETTES[preset] ?? PALETTES.viridis, t)
  }

  const [r, g, b] = rgb
  const outputs = new Map<string, unknown>()
  outputs.set('color', [r, g, b, 1])
  outputs.set('r', r)
  outputs.set('g', g)
  outputs.set('b', b)
  return outputs
}

export default defineNode({ ...declaration, executor })
