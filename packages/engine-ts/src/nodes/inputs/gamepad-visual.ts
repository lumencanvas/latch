import { defineNode } from '@/engine/defineNode'
import { gamepadVisualExecutor } from '../../executors/gamepad'
import declaration from '@/registry/inputs/gamepad-visual/node'

export default defineNode({ ...declaration, executor: gamepadVisualExecutor })
