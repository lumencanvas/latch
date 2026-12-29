import { defineNode } from '@/engine/defineNode'
import { timerExecutor } from '../../executors/timing'
import declaration from '@/registry/timing/timer/node'

export default defineNode({ ...declaration, executor: timerExecutor })
