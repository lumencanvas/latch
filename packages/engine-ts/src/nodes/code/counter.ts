import { defineNode } from '@/engine/defineNode'
import { counterExecutor } from '../../executors/code'
import declaration from '@/registry/code/counter/node'

export default defineNode({ ...declaration, executor: counterExecutor })
