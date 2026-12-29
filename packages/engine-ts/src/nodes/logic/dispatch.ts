import { defineNode } from '@/engine/defineNode'
import { dispatchExecutor } from '../../executors/utility'
import declaration from '@/registry/logic/dispatch/node'

export default defineNode({ ...declaration, executor: dispatchExecutor })
