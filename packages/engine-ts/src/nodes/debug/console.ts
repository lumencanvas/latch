import { defineNode } from '@/engine/defineNode'
import { consoleExecutor } from '../../executors/debug'
import declaration from '@/registry/debug/console/node'

export default defineNode({ ...declaration, executor: consoleExecutor })
