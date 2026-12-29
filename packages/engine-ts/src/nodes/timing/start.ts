import { defineNode } from '@/engine/defineNode'
import { startExecutor } from '../../executors/timing'
import declaration from '@/registry/timing/start/node'

export default defineNode({ ...declaration, executor: startExecutor })
