import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-chroma-key/node'

const executor = makeImageFxExecutor('chroma-key')

export default defineNode({ ...declaration, executor })
