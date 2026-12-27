import { defineNode } from '@/engine/defineNode'
import { integralExecutor } from '../../executors/signal'
import declaration from '@/registry/math/integral/node'

export default defineNode({ ...declaration, executor: integralExecutor })
