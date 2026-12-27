import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-scanlines/node'

const executor = makeImageFxExecutor('scanlines')

export default defineNode({ ...declaration, executor })
