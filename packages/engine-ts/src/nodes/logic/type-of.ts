import { defineNode } from '@/engine/defineNode'
import { typeOfExecutor } from '../../executors/utility'
import declaration from '@/registry/logic/type-of/node'

export default defineNode({ ...declaration, executor: typeOfExecutor })
