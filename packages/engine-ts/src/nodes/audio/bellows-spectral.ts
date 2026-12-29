import { defineNode } from '@/engine/defineNode'
import declaration, { effects } from '@/registry/audio/bellows-spectral/node'
import { fxExecutor } from './bellows-fx/fxExecutor'

export default defineNode({ ...declaration, executor: fxExecutor(effects) })
