import { defineNode } from '@/engine/defineNode'
import { envelopeExecutor } from '../../shared/audio/shared'
import declaration from '@/registry/audio/envelope/node'

export default defineNode({ ...declaration, executor: envelopeExecutor })
