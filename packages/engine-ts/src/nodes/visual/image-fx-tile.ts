import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-tile/node'

const executor = makeImageFxExecutor('tile')

export default defineNode({ ...declaration, executor })
