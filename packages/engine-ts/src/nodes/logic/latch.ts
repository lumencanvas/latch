import { defineNode } from '@/engine/defineNode'
import { latchExecutor } from '../../executors/utility'
import declaration from '@/registry/logic/latch/node'

export default defineNode({ ...declaration, executor: latchExecutor })
