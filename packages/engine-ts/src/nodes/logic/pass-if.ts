import { defineNode } from '@/engine/defineNode'
import { passIfExecutor } from '../../executors/utility'
import declaration from '@/registry/logic/pass-if/node'

export default defineNode({ ...declaration, executor: passIfExecutor })
