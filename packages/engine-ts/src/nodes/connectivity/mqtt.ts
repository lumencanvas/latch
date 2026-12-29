import { defineNode } from '@/engine/defineNode'
import { mqttExecutor } from '../../executors/mqtt'
import declaration from '@/registry/connectivity/mqtt/node'

export default defineNode({ ...declaration, executor: mqttExecutor })
