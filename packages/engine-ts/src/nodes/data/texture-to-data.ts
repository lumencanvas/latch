import { defineNode } from '@/engine/defineNode'
import { textureToDataExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/data/texture-to-data/node'

export default defineNode({ ...declaration, executor: textureToDataExecutor })
