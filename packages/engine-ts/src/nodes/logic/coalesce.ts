import { defineNode } from '@/engine/defineNode'
import { coalesceExecutor } from '../../executors/utility'
import declaration from '@/registry/logic/coalesce/node'

export default defineNode({ ...declaration, executor: coalesceExecutor })
