import { defineNode } from '@/engine/defineNode'
import { monitorExecutor } from '../../executors/debug'
import declaration from '@/registry/debug/monitor/node'

export default defineNode({ ...declaration, executor: monitorExecutor })
