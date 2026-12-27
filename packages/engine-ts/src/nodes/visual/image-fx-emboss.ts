import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-emboss/node'

const executor = makeImageFxExecutor('emboss')

export default defineNode({ ...declaration, executor })
