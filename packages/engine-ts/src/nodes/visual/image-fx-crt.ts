import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-crt/node'

const executor = makeImageFxExecutor('crt')

export default defineNode({ ...declaration, executor })
