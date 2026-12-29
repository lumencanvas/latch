import { defineNode } from '@/engine/defineNode'
import { equalizerExecutor } from '../../executors/debug'
import declaration from '@/registry/debug/equalizer/node'

export default defineNode({ ...declaration, executor: equalizerExecutor })
