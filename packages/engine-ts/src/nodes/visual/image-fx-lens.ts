import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-lens/node'

const executor = makeImageFxExecutor('lens')

export default defineNode({ ...declaration, executor })
