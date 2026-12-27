import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-normal-map/node'

const executor = makeImageFxExecutor('normal-map')

export default defineNode({ ...declaration, executor })
