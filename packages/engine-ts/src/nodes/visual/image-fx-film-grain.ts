import { defineNode } from '@/engine/defineNode'
import { makeImageFxExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/image-fx-film-grain/node'

const executor = makeImageFxExecutor('film-grain')

export default defineNode({ ...declaration, executor })
