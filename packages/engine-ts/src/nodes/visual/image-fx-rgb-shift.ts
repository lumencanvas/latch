import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-rgb-shift/node'

const executor = makeImageFxExecutor('chromatic-aberration')

export default defineNode({ ...declaration, executor })
