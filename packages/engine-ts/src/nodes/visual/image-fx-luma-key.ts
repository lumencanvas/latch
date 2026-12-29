import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-luma-key/node'

const executor = makeImageFxExecutor('luma-key')

export default defineNode({ ...declaration, executor })
