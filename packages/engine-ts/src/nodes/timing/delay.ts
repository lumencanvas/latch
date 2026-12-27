import { defineNode } from '@/engine/defineNode'
import { delayExecutor } from '../../executors/timing'
import declaration from '@/registry/timing/delay/node'

export default defineNode({ ...declaration, executor: delayExecutor })
