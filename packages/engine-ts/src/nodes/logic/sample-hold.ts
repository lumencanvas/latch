import { defineNode } from '@/engine/defineNode'
import { sampleHoldExecutor } from '../../executors/utility'
import declaration from '@/registry/logic/sample-hold/node'

export default defineNode({ ...declaration, executor: sampleHoldExecutor })
