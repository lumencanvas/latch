import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-glitch/node'

const executor = makeImageFxExecutor('glitch')

export default defineNode({ ...declaration, executor })
