import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-painterly/node'

const executor = makeImageFxExecutor('painterly')

export default defineNode({ ...declaration, executor })
