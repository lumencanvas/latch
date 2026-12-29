import { defineNode } from '@/engine/defineNode'
import { constantExecutor } from '../../executors/input'
import declaration from '@/registry/inputs/constant/node'

export default defineNode({ ...declaration, executor: constantExecutor })
