import { defineNode } from '@/engine/defineNode'
import { stepSequencerExecutor } from '../../executors/timing'
import declaration from '@/registry/timing/step-sequencer/node'

export default defineNode({ ...declaration, executor: stepSequencerExecutor })
