import { defineNode } from '@/engine/defineNode'
import { isNullExecutor } from '../../executors/utility'
import declaration from '@/registry/logic/is-null/node'

export default defineNode({ ...declaration, executor: isNullExecutor })
