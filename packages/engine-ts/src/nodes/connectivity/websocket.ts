import { defineNode } from '@/engine/defineNode'
import { websocketExecutor } from '../../executors/websocket'
import declaration from '@/registry/connectivity/websocket/node'

export default defineNode({ ...declaration, executor: websocketExecutor })
