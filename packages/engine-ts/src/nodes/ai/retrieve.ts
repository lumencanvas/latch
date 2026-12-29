import { defineNode } from '@/engine/defineNode'
import { retrieveExecutor } from '../../executors/rag'
import declaration from '@/registry/ai/retrieve/node'

export default defineNode({ ...declaration, executor: retrieveExecutor })
