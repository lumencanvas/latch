import { defineNode } from '@/engine/defineNode'
import { vectorMemoryExecutor } from '../../executors/rag'
import declaration from '@/registry/ai/vector-memory/node'

export default defineNode({ ...declaration, executor: vectorMemoryExecutor })
