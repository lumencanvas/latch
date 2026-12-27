import { defineNode } from '@/engine/defineNode'
import { intervalExecutor } from '../../executors/timing'
import declaration from '@/registry/timing/interval/node'

export default defineNode({ ...declaration, executor: intervalExecutor })
