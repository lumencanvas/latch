import { defineNode } from '@/engine/defineNode'
import { expressionExecutor } from '../../executors/code'
import declaration from '@/registry/code/expression/node'

export default defineNode({ ...declaration, executor: expressionExecutor })
