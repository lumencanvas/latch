import { defineNode } from '@/engine/defineNode'
import { templateExecutor } from '../../executors/code'
import declaration from '@/registry/code/template/node'

export default defineNode({ ...declaration, executor: templateExecutor })
