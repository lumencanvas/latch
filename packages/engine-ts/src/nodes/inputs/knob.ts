import { defineNode } from '@/engine/defineNode'
import { knobExecutor } from '../../executors/input'
import declaration from '@/registry/inputs/knob/node'

export default defineNode({ ...declaration, executor: knobExecutor })
