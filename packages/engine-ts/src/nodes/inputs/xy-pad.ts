import { defineNode } from '@/engine/defineNode'
import { xyPadExecutor } from '../../executors/input'
import declaration from '@/registry/inputs/xy-pad/node'

export default defineNode({ ...declaration, executor: xyPadExecutor })
