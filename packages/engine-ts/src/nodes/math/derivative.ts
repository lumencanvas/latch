import { defineNode } from '@/engine/defineNode'
import { derivativeExecutor } from '../../executors/signal'
import declaration from '@/registry/math/derivative/node'

export default defineNode({ ...declaration, executor: derivativeExecutor })
