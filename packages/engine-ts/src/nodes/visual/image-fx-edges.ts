import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-edges/node'

const executor = makeImageFxExecutor('edge-detect')

export default defineNode({ ...declaration, executor })
