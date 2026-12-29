import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-levels/node'

const executor = makeImageFxExecutor('levels')

export default defineNode({ ...declaration, executor })
