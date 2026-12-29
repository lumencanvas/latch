import { defineNode } from '@/engine/defineNode'
import { llmExecutor } from '../../executors/webllm'
import declaration from '@/registry/ai/llm/node'

export default defineNode({ ...declaration, executor: llmExecutor })
