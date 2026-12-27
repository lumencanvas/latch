import { defineNode } from '@/engine/defineNode'
import { receiveExecutor } from '../../executors/messaging'
import declaration from '@/registry/messaging/receive/node'

export default defineNode({ ...declaration, executor: receiveExecutor })
