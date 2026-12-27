import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { runImageFx } from '../../shared/visual/shared'
import declaration, { preset } from '@/registry/visual/gradient-texture/node'

const executor = (ctx: ExecutionContext) => runImageFx(ctx, preset)

export default defineNode({ ...declaration, executor })
