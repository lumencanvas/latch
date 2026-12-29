import { defineNode } from '@/engine/defineNode'
import { keyboardExecutor } from '../../executors/input'
import declaration from '@/registry/inputs/keyboard/node'

export default defineNode({ ...declaration, executor: keyboardExecutor })
