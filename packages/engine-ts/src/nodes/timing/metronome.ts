import { defineNode } from '@/engine/defineNode'
import { metronomeExecutor } from '../../executors/timing'
import declaration from '@/registry/timing/metronome/node'

export default defineNode({ ...declaration, executor: metronomeExecutor })
