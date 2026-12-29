import { defineNode } from '@/engine/defineNode'
import { gateExecutor } from '../../executors/logic'
import declaration from '@/registry/logic/gate/node'

export default defineNode({ ...declaration, executor: gateExecutor })
