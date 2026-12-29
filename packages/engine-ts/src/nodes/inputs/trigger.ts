import { defineNode } from '@/engine/defineNode'
import { triggerExecutor } from '../../executors/input'
import declaration from '@/registry/inputs/trigger/node'

export default defineNode({ ...declaration, executor: triggerExecutor })
