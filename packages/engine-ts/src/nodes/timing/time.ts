import { defineNode } from '@/engine/defineNode'
import { timeExecutor } from '../../executors/input'
import declaration from '@/registry/timing/time/node'

export default defineNode({ ...declaration, executor: timeExecutor })
