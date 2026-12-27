import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-posterize/node'

const executor = makeImageFxExecutor('posterize')

export default defineNode({ ...declaration, executor })
