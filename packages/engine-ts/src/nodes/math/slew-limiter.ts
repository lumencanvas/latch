import { defineNode } from '@/engine/defineNode'
import { slewLimiterExecutor } from '../../executors/signal'
import declaration from '@/registry/math/slew-limiter/node'

export default defineNode({ ...declaration, executor: slewLimiterExecutor })
