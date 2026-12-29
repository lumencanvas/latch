import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-crop/node'

const executor = makeImageFxExecutor('crop')

export default defineNode({ ...declaration, executor })
