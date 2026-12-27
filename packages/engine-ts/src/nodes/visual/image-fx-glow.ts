import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-glow/node'

const executor = makeImageFxExecutor('glow')

export default defineNode({ ...declaration, executor })
