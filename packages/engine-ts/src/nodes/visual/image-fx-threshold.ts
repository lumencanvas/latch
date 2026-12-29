import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-threshold/node'

const executor = makeImageFxExecutor('threshold')

export default defineNode({ ...declaration, executor })
