import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { PALETTES } from '@/utils/colorRamp'
import { runImageFx } from '../../shared/visual/shared'
import declaration, { preset } from '@/registry/visual/image-fx-color-map/node'

const executor = (ctx: ExecutionContext) => {
  const palette = ctx.str('palette', 'viridis')
  const stops = PALETTES[palette]
  if (!stops) return runImageFx(ctx, preset)
  // A named palette replaces the custom colours (the uniform takes [r, g, b] stops too).
  const controls = new Map(ctx.controls)
  controls.set('u_colors', stops)
  return runImageFx({ ...ctx, controls } as ExecutionContext, preset)
}

export default defineNode({ ...declaration, executor })
