import { defineNode } from '@/engine/defineNode'
import { tapTempoExecutor } from '../../executors/signal'
import declaration from '@/registry/timing/tap-tempo/node'

export default defineNode({ ...declaration, executor: tapTempoExecutor })
