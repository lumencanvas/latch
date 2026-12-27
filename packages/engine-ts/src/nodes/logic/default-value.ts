import { defineNode } from '@/engine/defineNode'
import { defaultValueExecutor } from '../../executors/utility'
import declaration from '@/registry/logic/default-value/node'

export default defineNode({ ...declaration, executor: defaultValueExecutor })
