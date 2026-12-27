import { defineNode } from '@/engine/defineNode'
import { springExecutor } from '../../executors/spring'
import declaration from '@/registry/math/spring/node'

export default defineNode({ ...declaration, executor: springExecutor })
