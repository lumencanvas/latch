import { defineNode } from '@/engine/defineNode'
import { httpExecutor } from '../../executors/http'
import declaration from '@/registry/connectivity/http-request/node'

export default defineNode({ ...declaration, executor: httpExecutor })
