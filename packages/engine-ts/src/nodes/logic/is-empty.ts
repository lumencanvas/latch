import { defineNode } from '@/engine/defineNode'
import { isEmptyExecutor } from '../../executors/utility'
import declaration from '@/registry/logic/is-empty/node'

export default defineNode({ ...declaration, executor: isEmptyExecutor })
