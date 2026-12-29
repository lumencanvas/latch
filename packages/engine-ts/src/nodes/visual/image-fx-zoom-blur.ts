import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-zoom-blur/node'

const executor = makeImageFxExecutor('zoom-blur')

export default defineNode({ ...declaration, executor })
