import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-mirror/node'

const executor = makeImageFxExecutor('mirror')

export default defineNode({ ...declaration, executor })
