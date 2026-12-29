import { defineNode } from '@/engine/defineNode'
import { textboxExecutor } from '../../executors/input'
import declaration from '@/registry/inputs/textbox/node'

export default defineNode({ ...declaration, executor: textboxExecutor })
