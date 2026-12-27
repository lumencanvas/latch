import { defineNode } from '@/engine/defineNode'
import { tweenToTargetExecutor } from '../../executors/signal'
import declaration from '@/registry/math/tween-to-target/node'

export default defineNode({ ...declaration, executor: tweenToTargetExecutor })
