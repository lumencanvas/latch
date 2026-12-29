import { defineNode } from '@/engine/defineNode'
import { functionExecutor } from '../../executors/code'
import declaration from '@/registry/code/function/node'

export default defineNode({ ...declaration, executor: functionExecutor })
