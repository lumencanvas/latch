import { defineNode } from '@/engine/defineNode'
import { toggleExecutor } from '../../executors/code'
import declaration from '@/registry/code/toggle/node'

export default defineNode({ ...declaration, executor: toggleExecutor })
