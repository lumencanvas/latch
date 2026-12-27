import { defineNode } from '@/engine/defineNode'
import { sliderExecutor } from '../../executors/input'
import declaration from '@/registry/inputs/slider/node'

export default defineNode({ ...declaration, executor: sliderExecutor })
