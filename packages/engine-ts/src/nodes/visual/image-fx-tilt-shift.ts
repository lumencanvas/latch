import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-tilt-shift/node'

const executor = makeImageFxExecutor('tilt-shift')

export default defineNode({ ...declaration, executor })
