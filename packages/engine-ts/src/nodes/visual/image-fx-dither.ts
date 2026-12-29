import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-dither/node'

const executor = makeImageFxExecutor('dither')

export default defineNode({ ...declaration, executor })
