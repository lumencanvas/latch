import { defineNode } from '@/engine/defineNode'
import { sendExecutor } from '../../executors/messaging'
import declaration from '@/registry/messaging/send/node'

export default defineNode({ ...declaration, executor: sendExecutor })
