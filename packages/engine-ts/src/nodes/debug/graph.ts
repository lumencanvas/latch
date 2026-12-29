import { defineNode } from '@/engine/defineNode'
import { graphExecutor } from '../../executors/debug'
import declaration from '@/registry/debug/graph/node'

export default defineNode({ ...declaration, executor: graphExecutor })
