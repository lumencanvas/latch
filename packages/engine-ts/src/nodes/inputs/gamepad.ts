import { defineNode } from '@/engine/defineNode'
import { gamepadExecutor } from '../../executors/gamepad'
import declaration from '@/registry/inputs/gamepad/node'

export default defineNode({ ...declaration, executor: gamepadExecutor })
