import { defineNode } from '@/engine/defineNode'
import { oscilloscopeExecutor } from '../../executors/debug'
import declaration from '@/registry/debug/oscilloscope/node'

export default defineNode({ ...declaration, executor: oscilloscopeExecutor })
