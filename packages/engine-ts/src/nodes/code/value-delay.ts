import { defineNode } from '@/engine/defineNode'
import { valueDelayExecutor } from '../../executors/code'
import declaration from '@/registry/code/value-delay/node'

export default defineNode({ ...declaration, executor: valueDelayExecutor })
