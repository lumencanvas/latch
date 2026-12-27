import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-kaleidoscope/node'

const executor = makeImageFxExecutor('kaleidoscope')

export default defineNode({ ...declaration, executor })
