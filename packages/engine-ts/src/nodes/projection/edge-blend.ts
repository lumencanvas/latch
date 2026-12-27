import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/projection/edge-blend/node'

const executor = makeImageFxExecutor('edge-blend')

export default defineNode({ ...declaration, executor })
